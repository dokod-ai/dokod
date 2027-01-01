// Exercise the same CFNetwork resolver with isolated settings.
#import "../agent-host/proxy_darwin.m"

int main(int argc, char **argv) {
    @autoreleasepool {
        NSDictionary *settings = nil;
        if (argc == 2) {
            NSData *data = [[NSString stringWithUTF8String:argv[1]] dataUsingEncoding:NSUTF8StringEncoding];
            settings = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
        }
        printf("%d\n", configured(settings));
        char *routes = resolveRoutes([NSURL URLWithString:@"https://example.org"], settings);
        if (routes) {
            puts(routes);
            free(routes);
        }
    }
}
