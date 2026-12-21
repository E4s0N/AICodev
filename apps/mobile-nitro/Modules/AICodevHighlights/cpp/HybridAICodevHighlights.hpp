#pragma once

#include <AICodevHighlights/HybridAICodevHighlightsSpec.hpp>

namespace margelo::nitro::app::aicodevhighlights {

class HybridAICodevHighlights : public HybridAICodevHighlightsSpec {
public:
  HybridAICodevHighlights() = default;

  std::optional<ArrayBuffer> tokenize(const std::string& source, double language) override;
};

} // namespace margelo::nitro::app::aicodevhighlights
