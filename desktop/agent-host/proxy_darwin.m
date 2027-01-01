//go:build darwin && arm64

#import <Foundation/Foundation.h>
#import <CFNetwork/CFNetwork.h>

// Keep PAC evaluation on this thread's run loop. An evaluation error has no routes.
static void finished(void *info, CFArrayRef proxies, CFErrorRef error) {
    if (!error && proxies) *(NSArray **)info = [(NSArray *)proxies retain];
}

static NSArray *evaluatePAC(NSDictionary *proxy, NSURL *url) {
    NSArray *result = nil;
    CFStreamClientContext context = {0, &result, NULL, NULL, NULL};
    NSURL *pac = proxy[(id)kCFProxyAutoConfigurationURLKey];
    NSString *script = proxy[(id)kCFProxyAutoConfigurationJavaScriptKey];
    if (!pac && !script.length) return nil;
    CFRunLoopSourceRef source = script.length
        ? CFNetworkExecuteProxyAutoConfigurationScript((CFStringRef)script, (CFURLRef)url, finished, &context)
        : CFNetworkExecuteProxyAutoConfigurationURL((CFURLRef)pac, (CFURLRef)url, finished, &context);
    if (!source) return nil;
    CFStringRef mode = CFSTR("dokod.proxy");
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, mode);
    CFRunLoopRunInMode(mode, 8, true);
    CFRunLoopSourceInvalidate(source);
    CFRelease(source);
    return [result autorelease];
}

static char *resolveRoutes(NSURL *url, NSDictionary *settings) {
    if (!url.host.length || !settings) return NULL;
    NSString *script = settings[@"ProxyAutoConfigJavaScript"];
    BOOL automatic = [settings[@"ProxyAutoConfigEnable"] boolValue];
    if (automatic && !script.length && ![settings[@"ProxyAutoConfigURLString"] length]) return NULL;
    NSArray *routes = [(NSArray *)CFNetworkCopyProxiesForURL((CFURLRef)url, (CFDictionaryRef)settings) autorelease];
    NSDictionary *first = routes.firstObject;
    NSString *kind = first[(id)kCFProxyTypeKey];
    BOOL pac = [kind isEqual:(id)kCFProxyTypeAutoConfigurationURL] ||
        [kind isEqual:(id)kCFProxyTypeAutoConfigurationJavaScript];
    if (pac)
        routes = evaluatePAC(first, url);
    else if (automatic && script.length) {
        pac = YES;
        routes = evaluatePAC(@{ (id)kCFProxyAutoConfigurationJavaScriptKey: script }, url);
    } else if ([settings[@"ProxyAutoDiscoveryEnable"] boolValue] && [kind isEqual:(id)kCFProxyTypeNone])
        return NULL; // Discovery supplied no usable policy.
    NSMutableArray *choices = [NSMutableArray array];
    for (NSDictionary *route in routes) {
        NSString *type = route[(id)kCFProxyTypeKey];
        if ([type isEqual:(id)kCFProxyTypeNone]) {
            // A manual proxy may have an implicit trailing "none". Only
            // an evaluated PAC can authorize fallback to a direct route.
            if (pac || !choices.count) [choices addObject:@"DIRECT"];
            continue;
        }
        NSString *scheme;
        if ([type isEqual:(id)kCFProxyTypeHTTP] || [type isEqual:(id)kCFProxyTypeHTTPS])
            scheme = @"http";
        else if ([type isEqual:(id)kCFProxyTypeSOCKS])
            scheme = @"socks5";
        else return NULL;
        NSString *host = route[(id)kCFProxyHostNameKey];
        NSNumber *port = route[(id)kCFProxyPortNumberKey];
        if (!host.length || port.intValue <= 0 || port.intValue > 65535) return NULL;
        if ([host containsString:@":"] && ![host hasPrefix:@"["])
            host = [NSString stringWithFormat:@"[%@]", host];
        [choices addObject:[NSString stringWithFormat:@"%@://%@:%@", scheme, host, port]];
    }
    if (!choices.count) return NULL;
    return strdup([choices componentsJoinedByString:@"\n"].UTF8String);
}

char *copyProxyRoute(const char *target) {
    @autoreleasepool {
        NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:target]];
        return resolveRoutes(url, [(NSDictionary *)CFNetworkCopySystemProxySettings() autorelease]);
    }
}

static BOOL configured(NSDictionary *settings) {
    // Unknown policy must go through resolution, never assume direct access.
    if (!settings) return YES;
    for (NSString *key in @[@"HTTPEnable", @"HTTPSEnable", @"SOCKSEnable",
                            @"ProxyAutoConfigEnable", @"ProxyAutoDiscoveryEnable"])
        if ([settings[key] boolValue]) return YES;
    for (NSString *key in @[@"__SCOPED__", @"__SUPPLEMENTAL__"]) {
        id entries = settings[key];
        if ([entries isKindOfClass:NSDictionary.class]) entries = [entries allValues];
        for (NSDictionary *entry in entries)
            if (configured(entry)) return YES;
    }
    return NO;
}

int proxyConfigured(void) {
    @autoreleasepool {
        return configured([(NSDictionary *)CFNetworkCopySystemProxySettings() autorelease]);
    }
}
