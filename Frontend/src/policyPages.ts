// The policy and contact pages' titles, types and loading, shared by the public pages and the console editor
import { useEffect, useState } from 'react'
import { getJson } from './lib/api'

export const titles = {
  privacy: ["Privacy Policy","سياسة الخصوصية"],
  terms: ["Terms and Conditions","الشروط والأحكام"],
  refunds: ["Refund Policy","سياسة الاسترداد"],
}

export type Policy = keyof typeof titles
export const policyKeys = Object.keys(titles) as Policy[]

export type Copy = { en: string; ar: string }
export type Contact = { email: string; whatsapp: string }
type Pages = Record<Policy, Copy> & { contact: Contact }
type Row = { slug: keyof Pages; content: Copy | Contact; updatedAt: string }

export function usePages(admin = false) {
  const [data, setData] = useState<{ pages: Pages; dates: Partial<Record<Policy, string>> }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    getJson<Row[]>(admin ? '/api/admin/site-pages' : '/api/site-pages', { signal: controller.signal }).then(rows => {
      const pages = {} as Pages
      const dates: Partial<Record<Policy, string>> = {}
      for (const row of rows) {
        if (row.slug === 'contact' && 'email' in row.content) pages.contact = row.content
        else if (row.slug !== 'contact' && 'en' in row.content) {
          pages[row.slug] = row.content
          dates[row.slug] = row.updatedAt
        }
      }
      if (!pages.contact || policyKeys.some(key => !pages[key]?.en || !pages[key]?.ar || !dates[key])) {
        throw new Error('Missing site page data')
      }
      if (!controller.signal.aborted) setData({ pages, dates })
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [admin])
  return { data, failed }
}
