import { PolicyLinks } from '../../../Policies'
import type { HomeStrings } from '../strings'
import { Link } from 'react-router-dom'
import { Brand } from './Navbar'

export default function Footer({ t, appearance = 'default' }: { t: HomeStrings; appearance?: 'default' | 'board' }) {
  if (appearance === 'default') return <footer className="home-footer home-container"><p><Link to="/">{t.brand}</Link><span> · {t.footerTagline}</span></p><PolicyLinks /><Link to="/contact">{t.contact}</Link><p>© {new Date().getFullYear()} {t.brand}</p></footer>
  const openHelp = () => window.dispatchEvent(new Event('hafletna:open-help'))
  return <>
    <footer className="board-footer"><div className="home-container"><div className="board-footer-brand"><Brand name={t.brand} /><p>© {new Date().getFullYear()} {t.brand}. {t.rights}</p></div>
      <div className="board-footer-links"><button type="button" onClick={openHelp}>{t.help}</button><PolicyLinks /><Link className="home-text-link" to="/contact">{t.contact}</Link></div>
    </div></footer>

  </>
}
