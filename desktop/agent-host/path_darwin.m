//go:build darwin && arm64

#import <Foundation/Foundation.h>
#import <SystemConfiguration/SystemConfiguration.h>

// Observe the route and its source addresses, not unrelated interfaces,
// Wi-Fi signal strength or temporary IPv6 address rotation.
char *copyPrimaryPath(void) {
    @autoreleasepool {
        NSArray *keys = @[@"State:/Network/Global/IPv4", @"State:/Network/Global/IPv6", @"State:/Network/Global/Proxies"];
        NSArray *patterns = @[@"State:/Network/Service/[^/]+/IPv4"];
        NSDictionary *state = [(NSDictionary *)SCDynamicStoreCopyMultiple(
            NULL, (CFArrayRef)keys, (CFArrayRef)patterns) autorelease];
        if (!state) return NULL;

        NSMutableArray *path = [NSMutableArray array];
        for (NSString *key in keys) {
            NSDictionary *route = state[key];
            if ([key hasSuffix:@"Proxies"]) {
                // Compare the settings in memory. Never log PAC URLs or proxy addresses.
                if (route) {
                    // Stable order avoids invalidating connections when the same
                    // dictionary is returned in a different enumeration order.
                    NSData *data = [NSJSONSerialization isValidJSONObject:route] ? [NSJSONSerialization dataWithJSONObject:route options:NSJSONWritingSortedKeys error:NULL] : nil;
                    [path addObject:data ? [data base64EncodedStringWithOptions:0] : route.description];
                }
                continue;
            }
            NSString *name = route[@"PrimaryInterface"];
            if (!name) continue;
            [path addObjectsFromArray:@[key, name, route[@"Router"] ?: @""]];
            if ([key hasSuffix:@"IPv4"]) {
                // Two Wi-Fi networks can use the same interface, address and
                // gateway IP. Use macOS's network signature when available.
                NSString *service = [NSString stringWithFormat:@"State:/Network/Service/%@/IPv4", route[@"PrimaryService"]];
                NSDictionary *ipv4 = state[service];
                [path addObject:ipv4[@"NetworkSignature"] ?: @""];
                NSArray *addresses = ipv4[@"Addresses"];
                [path addObjectsFromArray:[addresses sortedArrayUsingSelector:@selector(compare:)] ?: @[]];
            }
        }
        return strdup([path componentsJoinedByString:@"|"].UTF8String);
    }
}
