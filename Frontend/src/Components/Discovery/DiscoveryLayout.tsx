import { Outlet, useLocation } from 'react-router-dom'
import { policyKeys } from '../../policyPages'
import { Suspense } from 'react'
import { usePreferences } from '../Auth/preferences'
import { homeStrings } from '../Homepage/strings'
import Navbar from '../Homepage/components/Navbar'
import Footer from '../Homepage/components/Footer'
import '../Homepage/Homepage.css'
import './Discovery.css'

export default function DiscoveryLayout() {
  const { lang, theme } = usePreferences()
  const t = homeStrings[lang]
  const path = useLocation().pathname.toLowerCase().replace(/\/+$/, '')
  const useBoardFooter = path === '/contact' || policyKeys.some(key => path === '/' + key)
  return <div className="home-root discovery-root" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-theme={theme}>
    <a className="home-skip-link" href="#discovery-main">{t.skip}</a>
    <Navbar t={t} />
    <main id="discovery-main" tabIndex={-1}><Suspense fallback={<div className="home-container" role="status" style={{ paddingBlock: 80 }}>{lang === 'ar' ? 'جارٍ تحميل الصفحة...' : 'Loading page...'}</div>}><Outlet /></Suspense></main>
    {useBoardFooter
      ? <div className="home-board"><Footer t={t} appearance="board" /></div>
      : <Footer t={t} />}
  </div>
}
