//go:build darwin && arm64

#import <Foundation/Foundation.h>
#import <Security/Security.h>

// Project additional CA trust only. A PEM bundle cannot represent per-app,
// per-host or usage restrictions, so never broaden those exceptions.
static BOOL trustedForTLS(NSArray *rules) {
    BOOL trusted = !rules.count;
    for (NSDictionary *rule in rules) {
        SecPolicyRef policy = (SecPolicyRef)rule[(id)kSecTrustSettingsPolicy];
        if (policy) {
            NSDictionary *props = [(NSDictionary *)SecPolicyCopyProperties(policy) autorelease];
            if (![props[(id)kSecPolicyOid] isEqual:(id)kSecPolicyAppleSSL]) continue;
            if (props[(id)kSecPolicyName] || [props[(id)kSecPolicyClient] boolValue]) return NO;
        }
        NSNumber *result = rule[(id)kSecTrustSettingsResult];
        if (result && result.intValue == kSecTrustSettingsResultDeny) return NO;
        if (rule[(id)kSecTrustSettingsApplication] || rule[(id)kSecTrustSettingsPolicyString] ||
            rule[(id)kSecTrustSettingsKeyUsage] || rule[(id)kSecTrustSettingsAllowedError]) continue;
        if (!result || result.intValue == kSecTrustSettingsResultTrustRoot) trusted = YES;
    }
    return trusted;
}

char *copyTrustedRoots(void) {
    @autoreleasepool {
        NSMutableString *pem = [NSMutableString string];
        NSMutableSet *seen = [NSMutableSet set];
        for (SecTrustSettingsDomain d = kSecTrustSettingsDomainUser; d <= kSecTrustSettingsDomainAdmin; d++) {
            CFArrayRef certs = NULL;
            OSStatus status = SecTrustSettingsCopyCertificates(d, &certs);
            if (status == errSecNoTrustSettings || status == errSecItemNotFound) continue;
            if (status != errSecSuccess) return NULL;
            for (id item in [(NSArray *)certs autorelease]) {
                if ([seen containsObject:item]) continue;
                [seen addObject:item];
                SecCertificateRef cert = (SecCertificateRef)item;
                CFArrayRef rules = NULL;
                if (SecTrustSettingsCopyTrustSettings(cert, d, &rules) != errSecSuccess) continue;
                if (!trustedForTLS([(NSArray *)rules autorelease])) continue;
                NSData *der = [(NSData *)SecCertificateCopyData(cert) autorelease];
                [pem appendFormat:@"-----BEGIN CERTIFICATE-----\n%@\n-----END CERTIFICATE-----\n",
                    [der base64EncodedStringWithOptions:NSDataBase64Encoding64CharacterLineLength | NSDataBase64EncodingEndLineWithLineFeed]];
            }
        }
        return strdup(pem.UTF8String);
    }
}
