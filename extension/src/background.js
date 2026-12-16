if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error("Failed to configure side panel:", err));
} else if (typeof browser !== "undefined" && browser.sidebarAction) {
  browser.action.onClicked.addListener(() => {
    browser.sidebarAction.toggle().catch((err) => {
      console.error("Failed to toggle sidebar:", err);
    });
  });
}
