#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface AICodevSourceTextManager : RCTViewManager
@end

@implementation AICodevSourceTextManager

RCT_EXPORT_MODULE(AICodevSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface AICodevSourceTextRunManager : RCTViewManager
@end

@implementation AICodevSourceTextRunManager

RCT_EXPORT_MODULE(AICodevSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
