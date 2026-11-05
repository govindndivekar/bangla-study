const MENU_ID = 'study-selection';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Study in Bangla Study',
    contexts: ['selection'],
  });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) return;

  // Chrome only allows this while handling the click, so it must come before any awaited call.
  if (tab?.windowId !== undefined) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});

  void chrome.storage.session.set({
    pendingPassage: { text: info.selectionText, url: info.pageUrl, title: tab?.title, at: Date.now() },
  });
});
