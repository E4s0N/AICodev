#import "AICodevSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "AICodevSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/AICodevSourceTextSpec/Props.h>
#import <react/renderer/components/AICodevSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface AICodevSourceTextRun () <RCTAICodevSourceTextRunViewProtocol>

@end

@implementation AICodevSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      AICodevSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const AICodevSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<AICodevSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<AICodevSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> AICodevSourceTextRunCls(void) {
  return AICodevSourceTextRun.class;
}

@end
