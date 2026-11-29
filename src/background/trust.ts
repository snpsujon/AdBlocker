/**
 * True only for messages from our own extension pages (popup, options): same extension id AND a
 * sender URL inside this extension. Content scripts share the id but carry the web page's URL.
 */
export function isTrustedSender(
  sender: Pick<chrome.runtime.MessageSender, 'id' | 'url'>,
  runtimeId: string,
  extensionOrigin: string,
): boolean {
  return sender.id === runtimeId && typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin);
}
