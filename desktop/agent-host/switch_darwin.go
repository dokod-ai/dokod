//go:build darwin && arm64

package main

import (
	"errors"
	"net"
	"sync"
	"time"

	"github.com/containers/gvisor-tap-vsock/pkg/services/dns"
	"github.com/containers/gvisor-tap-vsock/pkg/services/forwarder"
	"github.com/containers/gvisor-tap-vsock/pkg/tap"
	"gvisor.dev/gvisor/pkg/tcpip"
	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/header"
	"gvisor.dev/gvisor/pkg/tcpip/network/arp"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"gvisor.dev/gvisor/pkg/tcpip/stack"
	"gvisor.dev/gvisor/pkg/tcpip/transport/icmp"
	"gvisor.dev/gvisor/pkg/tcpip/transport/tcp"
	"gvisor.dev/gvisor/pkg/tcpip/transport/udp"
	"gvisor.dev/gvisor/pkg/waiter"
)

const gateway = "192.168.127.1"

// virtualnetwork.New dials the destination before the guest can send Host or
// ClientHello. Compose the same tap, DNS and forwarders with a TCP hook before
// that dial. The guest has a static IP, no DHCP or host port mappings.
func newSwitch(resolve proxyResolver) (*tap.Switch, net.Listener, error) {
	link, err := tap.NewLinkEndpoint(false, 1500, "5a:94:ef:e4:0c:dd", gateway, []string{gateway})
	if err != nil {
		return nil, nil, err
	}
	sw := tap.NewSwitch(false)
	link.Connect(sw)
	sw.Connect(link)
	s := stack.New(stack.Options{
		NetworkProtocols:   []stack.NetworkProtocolFactory{ipv4.NewProtocol, arp.NewProtocol},
		TransportProtocols: []stack.TransportProtocolFactory{tcp.NewProtocol, udp.NewProtocol, icmp.NewProtocol4},
	})
	if e := s.CreateNIC(1, link); e != nil {
		return nil, nil, errors.New(e.String())
	}
	addr := tcpip.AddrFrom4Slice(net.ParseIP(gateway).To4())
	if e := s.AddProtocolAddress(1, tcpip.ProtocolAddress{Protocol: ipv4.ProtocolNumber, AddressWithPrefix: addr.WithPrefix()}, stack.AddressProperties{}); e != nil {
		return nil, nil, errors.New(e.String())
	}
	s.SetSpoofing(1, true)
	s.SetPromiscuousMode(1, true)
	s.SetRouteTable([]tcpip.Route{{Destination: header.IPv4EmptySubnet, NIC: 1}})
	listen := func(port uint16) (net.Listener, error) {
		return gonet.ListenTCP(s, tcpip.FullAddress{NIC: 1, Addr: addr, Port: port}, ipv4.ProtocolNumber)
	}
	packets, err := gonet.DialUDP(s, &tcpip.FullAddress{NIC: 1, Addr: addr, Port: 53}, nil, ipv4.ProtocolNumber)
	if err != nil {
		return nil, nil, err
	}
	queries, err := listen(53)
	if err != nil {
		return nil, nil, err
	}
	names, err := dns.New(packets, queries, nil)
	if err != nil {
		return nil, nil, err
	}
	go names.Serve()
	go names.ServeTCP()
	proxy, err := listen(3128)
	if err != nil {
		return nil, nil, err
	}
	go serveHTTP(proxy, resolve)
	plain := make(requests)
	go serveHTTP(plain, resolve)
	var lock sync.Mutex
	raw := forwarder.TCP(s, nil, &lock, false, 1024, 10*time.Second)
	datagrams := forwarder.UDP(s, nil, &lock, false)
	ping := forwarder.ICMP(s, nil, &lock)
	s.SetTransportProtocolHandler(icmp.ProtocolNumber4, ping.HandlePacket)
	web := tcp.NewForwarder(s, 0, 1024, func(r *tcp.ForwarderRequest) {
		var q waiter.Queue
		ep, e := r.CreateEndpoint(&q)
		r.Complete(false)
		if e == nil {
			transparent(gonet.NewTCPConn(&q, ep), resolve, plain)
		}
	})
	s.SetTransportProtocolHandler(tcp.ProtocolNumber, func(id stack.TransportEndpointID, p *stack.PacketBuffer) bool {
		if blockedIP(net.IP(id.LocalAddress.AsSlice())) {
			return false
		}
		if (id.LocalPort == 80 || id.LocalPort == 443) && proxyConfigured() {
			return web.HandlePacket(id, p)
		}
		return raw.HandlePacket(id, p)
	})
	s.SetTransportProtocolHandler(udp.ProtocolNumber, func(id stack.TransportEndpointID, p *stack.PacketBuffer) bool {
		if blockedIP(net.IP(id.LocalAddress.AsSlice())) {
			return false
		}
		// HTTP proxies cannot relay QUIC. Allow clients to negotiate HTTP over TCP.
		if id.LocalPort == 443 && proxyConfigured() {
			return false
		}
		return datagrams.HandlePacket(id, p)
	})
	probe, err := listen(17836)
	return sw, probe, err
}
