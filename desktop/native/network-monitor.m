#import <AppKit/AppKit.h>
#import <SystemConfiguration/SystemConfiguration.h>
#include <unistd.h>

extern int proxyConfigured(void);

static NSString *const v4 = @"State:/Network/Global/IPv4";
static NSString *const v6 = @"State:/Network/Global/IPv6";
static NSString *const proxies = @"State:/Network/Global/Proxies";

static void report(SCDynamicStoreRef store, const char *kind) {
    @autoreleasepool {
        NSDictionary *state = [(NSDictionary *)SCDynamicStoreCopyMultiple(store,
            (CFArrayRef)@[v4, v6, proxies], NULL) autorelease];
        BOOL four = state[v4][@"PrimaryInterface"] != nil;
        BOOL six = state[v6][@"PrimaryInterface"] != nil;
        const char *family = !state ? "unknown" : four ? (six ? "dual" : "v4") : six ? "v6" : "none";
        const char *proxy = !state[proxies] ? "unknown" : proxyConfigured() ? "configured" : "off";
        printf("%s %s %s\n", kind, family, proxy);
    }
}

static void changed(SCDynamicStoreRef store, CFArrayRef keys, void *info) {
    @autoreleasepool {
        NSArray *changes = (NSArray *)keys;
        if ([changes containsObject:v4] || [changes containsObject:v6]) report(store, "route");
        if ([changes containsObject:proxies]) report(store, "proxy");
        for (NSString *key in changes) {
            if ([key hasPrefix:@"State:/Network/Interface/"]) {
                report(store, "interface");
                break;
            }
        }
    }
}

// Only fixed categories cross the pipe. The daemon's stdin pipe owns our lifetime.
int monitorNetwork(void) {
    @autoreleasepool {
        setvbuf(stdout, NULL, _IOLBF, 0);
        dispatch_queue_t queue = dispatch_get_main_queue();
        dispatch_source_t input = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, STDIN_FILENO, 0, queue);
        if (!input) return 1;
        dispatch_source_set_event_handler(input, ^{ _exit(0); });
        dispatch_resume(input);
        SCDynamicStoreRef store = SCDynamicStoreCreate(NULL, CFSTR("dokod network monitor"), changed, NULL);
        NSArray *patterns = @[@"State:/Network/Interface/[^/]+/(Link|IPv4|IPv6)"];
        if (!store || !SCDynamicStoreSetNotificationKeys(store, (CFArrayRef)@[v4, v6, proxies], (CFArrayRef)patterns)) return 1;
        CFRunLoopSourceRef source = SCDynamicStoreCreateRunLoopSource(NULL, store, 0);
        if (!source) return 1;
        CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        [center addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:nil
                        usingBlock:^(NSNotification *note) { puts("sleep"); }];
        [center addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:nil
                        usingBlock:^(NSNotification *note) { puts("wake"); report(store, "initial"); }];
        report(store, "initial");
        CFRunLoopRun();
        return 1;
    }
}
