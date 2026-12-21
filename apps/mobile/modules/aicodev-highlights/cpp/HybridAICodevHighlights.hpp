#pragma once

#include "HybridAICodevHighlightsSpec.hpp"

namespace margelo::nitro::aicodevhighlights {

class HybridAICodevHighlights : public HybridAICodevHighlightsSpec {
public:
  HybridAICodevHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::aicodevhighlights
