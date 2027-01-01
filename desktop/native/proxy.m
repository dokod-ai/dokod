#import <Foundation/Foundation.h>
#import <CFNetwork/CFNetwork.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int monitorNetwork(void);

extern char *copyProxyRoute(const char *);

// The settings as JSON, without those of single interfaces.
static int printSettings(void) {
    @autoreleasepool {
        NSDictionary *all = [(NSDictionary *)CFNetworkCopySystemProxySettings() autorelease];
        if (!all) return 1;
        NSMutableDictionary *settings = [NSMutableDictionary dictionary];
        for (NSString *key in all)
            if (![key hasPrefix:@"__"]) settings[key] = all[key];
        if (![NSJSONSerialization isValidJSONObject:settings]) return 1;
        NSData *json = [NSJSONSerialization dataWithJSONObject:settings options:0 error:NULL];
        return json && fwrite(json.bytes, 1, json.length, stdout) == json.length ? 0 : 1;
    }
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    if (!strcmp(argv[1], "--monitor")) return monitorNetwork();
    if (!strcmp(argv[1], "--settings")) return printSettings();
    char *routes = copyProxyRoute(argv[1]);
    if (!routes) return 1;
    fputs(routes, stdout);
    free(routes);
    return 0;
}
