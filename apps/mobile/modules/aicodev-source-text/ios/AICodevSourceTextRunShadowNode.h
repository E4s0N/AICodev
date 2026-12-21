#pragma once

#include <react/renderer/components/AICodevSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/AICodevSourceTextSpec/Props.h>
#include <react/renderer/components/AICodevSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char AICodevSourceTextRunComponentName[];

using AICodevSourceTextRunShadowNode =
    ConcreteViewShadowNode<AICodevSourceTextRunComponentName, AICodevSourceTextRunProps,
                           AICodevSourceTextRunEventEmitter, AICodevSourceTextRunState>;
} // namespace facebook::react
