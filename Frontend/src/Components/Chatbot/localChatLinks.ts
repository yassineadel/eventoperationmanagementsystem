import type { ChatLink } from './types'

/** Voice and text replies can link to routes in this app only. */
export function localChatLinks(links: ChatLink[]): ChatLink[] {
  if (!Array.isArray(links)) return []
  return links.filter(link => {
    if (typeof link?.label !== 'string' || typeof link.to !== 'string') return false
    const path = link.to
    return path.startsWith('/') && !path.startsWith('//') && !/[\\\s]/.test(path)
  })
}
