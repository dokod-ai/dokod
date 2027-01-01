// Desktop 0.0.28–0.0.30 registered an agent inside the app bundle.
// This bridge can inspect and retire that registration, never create one.
#include <node_api.h>
#import <Foundation/Foundation.h>
#import <ServiceManagement/ServiceManagement.h>

static NSString *Argument(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value value;
  if (napi_get_cb_info(env, info, &argc, &value, NULL, NULL) != napi_ok || argc < 1) {
    napi_throw_error(env, "login-item", "Missing login item plist name");
    return nil;
  }
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != napi_ok) {
    napi_throw_error(env, "login-item", "Unreadable login item plist name");
    return nil;
  }
  char *bytes = malloc(length + 1);
  if (!bytes || napi_get_value_string_utf8(env, value, bytes, length + 1, &length) != napi_ok) {
    free(bytes);
    napi_throw_error(env, "login-item", "Unreadable login item plist name");
    return nil;
  }
  NSString *name = [NSString stringWithUTF8String:bytes];
  free(bytes);
  return name;
}

static BOOL ThrowServiceError(napi_env env, NSError *error) {
  const char *code = "login-item";
  switch (error.code) {
    case kSMErrorJobNotFound: code = "not-found"; break;
    case kSMErrorLaunchDeniedByUser: code = "denied"; break;
    case kSMErrorInvalidSignature: code = "invalid-signature"; break;
    default: break;
  }
  NSString *message = error.localizedDescription ?: @"SMAppService failed";
  napi_value codeValue, messageValue, failure;
  napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &codeValue);
  napi_create_string_utf8(env, message.UTF8String, NAPI_AUTO_LENGTH, &messageValue);
  napi_create_error(env, codeValue, messageValue, &failure);
  napi_throw(env, failure);
  return NO;
}

static napi_value Status(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    NSString *name = Argument(env, info);
    if (!name) return NULL;
    NSString *status = @"not-found";
    switch ([SMAppService agentServiceWithPlistName:name].status) {
      case SMAppServiceStatusNotRegistered: status = @"not-registered"; break;
      case SMAppServiceStatusEnabled: status = @"enabled"; break;
      case SMAppServiceStatusRequiresApproval: status = @"requires-approval"; break;
      case SMAppServiceStatusNotFound: status = @"not-found"; break;
    }
    napi_value result;
    napi_create_string_utf8(env, status.UTF8String, NAPI_AUTO_LENGTH, &result);
    return result;
  }
}

static napi_value Unregister(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    NSString *name = Argument(env, info);
    if (!name) return NULL;
    NSError *error = nil;
    if (![[SMAppService agentServiceWithPlistName:name] unregisterAndReturnError:&error]) {
      if (!error) error = [NSError errorWithDomain:@"SMAppServiceErrorDomain" code:kSMErrorInternalFailure userInfo:nil];
      ThrowServiceError(env, error);
    }
    return NULL;
  }
}

NAPI_MODULE_INIT() {
  napi_value status, unregisterAgent;
  napi_create_function(env, "status", NAPI_AUTO_LENGTH, Status, NULL, &status);
  napi_create_function(env, "unregister", NAPI_AUTO_LENGTH, Unregister, NULL, &unregisterAgent);
  napi_set_named_property(env, exports, "status", status);
  napi_set_named_property(env, exports, "unregister", unregisterAgent);
  return exports;
}
