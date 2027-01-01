"use strict";

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow React Native Modal, which hides a page opened from a notification",
    },
    schema: [],
    messages: {
      noNativeModal:
        "Do not import Modal. It covers a page opened from a notification. Use PageModal from @/components/ui/page-modal, or BottomSheet.",
    },
  },
  create(context) {
    return {
      ImportSpecifier(node) {
        if (node.parent.source.value === "react-native" && node.imported.name === "Modal") {
          context.report({ node, messageId: "noNativeModal" });
        }
      },
    };
  },
};
