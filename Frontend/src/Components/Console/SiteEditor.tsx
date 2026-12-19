import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { patchJson } from '../../lib/api'
import { policyKeys, usePages, type Policy, type Copy, type Contact } from '../../policyPages'
import { Loading } from './ui'

const titles = { terms: 'Terms and Conditions', privacy: 'Privacy Policy', refunds: 'Refund Policy', contact: 'Contact us' }

function Editor({ slug, initial }: { slug: Policy | 'contact'; initial: Copy | Contact }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const content = slug === 'contact'
      ? { email: String(values.get('email')).trim(), whatsapp: String(values.get('whatsapp')).trim().replace(/^\+/, '').replace(/[\s()-]/g, '') }
      : { en: values.get('en'), ar: values.get('ar') }
    setBusy(true)
    setMessage('')
    try {
      await patchJson('/api/admin/site-pages/' + slug, content)
      setMessage('Published successfully.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not publish changes.')
    } finally {
      setBusy(false)
    }
  }
  return <details className="cx-card" open={slug === 'contact'}>
    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{titles[slug]}</summary>
    <form onSubmit={publish} onChange={() => setMessage('Unpublished changes')} style={{ display: 'grid', gap: 16, marginTop: 20 }}>
      {'email' in initial ? <>
        <p>Leave either field blank to show “Coming soon” on its card. Publishing a contact detail activates its link immediately.</p>
        <label>Public support email<input className="cx-input" name="email" type="email" maxLength={254} defaultValue={initial.email} disabled={busy} /></label>
        <label>WhatsApp with country code<input className="cx-input" name="whatsapp" type="tel" placeholder="+20 …" defaultValue={initial.whatsapp} disabled={busy} /></label>
      </> : <>
        <p>Start a heading with ## followed by a space. Use a new line for each paragraph. Publishing updates both languages together.</p>
        {slug === 'refunds' && <strong>Editing this text does not change refund eligibility, fees or deadlines in the booking system.</strong>}
        {(['en', 'ar'] as const).map(lang => <label key={lang}>{lang === 'en' ? 'English' : 'Arabic'}
          <textarea className="cx-input" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={14} name={lang} required maxLength={12000} defaultValue={initial[lang]} disabled={busy} />
        </label>)}
      </>}
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="cx-btn is-primary" disabled={busy}>{busy ? 'Publishing…' : 'Publish changes'}</button>
        <Link to={'/' + slug} target="_blank" rel="noopener">View live page ↗</Link>
        <span role="status">{message}</span>
      </div>
    </form>
  </details>
}

export default function SiteEditor() {
  const { data, failed } = usePages(true)
  if (failed) return <p role="alert">Could not load site pages. Refresh to try again.</p>
  if (!data) return <Loading />
  return <div style={{ display: 'grid', gap: 16 }}>
    <h1>Policies &amp; contact</h1>
    <p>Publish each page separately. Changes are public as soon as you publish.</p>
    <Editor slug="contact" initial={data.pages.contact} />
    {policyKeys.map(key => <Editor key={key} slug={key} initial={data.pages[key]} />)}
  </div>
}
