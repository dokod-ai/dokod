# Third-Party Licenses

This directory holds the verbatim upstream license and notice texts for the major third-party open-source components referenced in [`NOTICE`](../../../NOTICE):

| Component | License | File(s) |
| --- | --- | --- |
| Electron | MIT | [`electron.LICENSE`](electron.LICENSE) |
| Playwright (`playwright-core`) | Apache-2.0 | [`playwright-core.LICENSE`](playwright-core.LICENSE), [`playwright-core.NOTICE`](playwright-core.NOTICE) |
| `electron-updater` | MIT | [`electron-updater.LICENSE`](electron-updater.LICENSE) |
| `ws` | MIT | [`ws.LICENSE`](ws.LICENSE) |
| `diff` (`jsdiff`) | BSD-3-Clause | [`diff.LICENSE`](diff.LICENSE) |
| `Code-Hex/vz` | MIT | [`vz.LICENSE`](vz.LICENSE) |
| `containers/gvisor-tap-vsock` | Apache-2.0 | [`gvisor-tap-vsock.LICENSE`](gvisor-tap-vsock.LICENSE) |
| gVisor | Apache-2.0 | [`gvisor.LICENSE`](gvisor.LICENSE) |
| `inetaf/tcpproxy` | Apache-2.0 | [`tcpproxy.LICENSE`](tcpproxy.LICENSE) |
| `klauspost/compress` | BSD-3-Clause / Apache-2.0 / MIT | [`klauspost-compress.LICENSE`](klauspost-compress.LICENSE) |
| `golang.org/x/net`, `golang.org/x/sys` | BSD-3-Clause | [`golang-x.LICENSE`](golang-x.LICENSE) |
| `vercel-labs/agent-desktop` | Apache-2.0 | [`native/licenses/agent-desktop.LICENSE`](../../native/licenses/agent-desktop.LICENSE) |

Optional on-demand voice input downloads (Sherpa-ONNX, ONNX Runtime) are not bundled in this repository or installer; their license texts (`SherpaOnnx-LICENSE.txt`, `ONNXRuntime-LICENSE.txt`, `ONNXRuntime-ThirdPartyNotices.txt`) are pinned in [`voice-input.json`](../../voice-input.json) and downloaded alongside the runtime when enabled.
