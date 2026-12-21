import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useAuth } from '../auth';
import { Brand, LogoMark } from '../components/Logo';
import { Icon } from '../components/Icons';

export function AppLayout() {
  const { t, toggleLang } = useI18n();
  const { user, company, logout } = useAuth();
  const nav = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  const links = (
    <>
      <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
        <Icon name="dashboard" /> {t('nav.dashboard')}
      </NavLink>
      <NavLink to="/gallery" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
        <Icon name="gallery" /> {t('nav.gallery')}
      </NavLink>
      <NavLink to="/compare" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
        <Icon name="compare" /> {t('nav.compare')}
      </NavLink>
      <NavLink to="/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
        <Icon name="settings" /> {t('nav.settings')}
      </NavLink>
    </>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand companyName={company.company_name} companyTagline={company.company_tagline} />
        <NavLink to="/new" className={({ isActive }) => `nav-link cta ${isActive ? 'active' : ''}`}>
          <Icon name="plus" strokeWidth={2.6} /> {t('nav.new')}
        </NavLink>
        {links}
        <div className="nav-spacer" />
        <div className="side-user">
          <div className="row">
            <div style={{ width: 34, height: 34, borderRadius: 10, background: 'rgba(255,255,255,0.1)', display: 'grid', placeItems: 'center', flex: 'none' }}>
              <Icon name="user" size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="side-user-name">{user?.name}</div>
              <div className="side-user-role">{user?.role === 'admin' ? 'Admin' : 'Employee'}</div>
            </div>
          </div>
          <div className="side-actions">
            <button className="btn on-dark btn-sm" style={{ flex: 1 }} onClick={toggleLang} aria-label={t('set.language')}>
              <Icon name="globe" size={15} /> {t('common.lang')}
            </button>
            <button className="btn on-dark btn-sm" style={{ flex: 1 }} onClick={doLogout}>
              <Icon name="logout" size={15} /> {t('nav.logout')}
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="row" style={{ gap: 10, minWidth: 0 }}>
            <div className="brand-mark">
              <LogoMark size={20} />
            </div>
            <div className="topbar-title ellipsis">{company.company_name}</div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn on-dark btn-sm" onClick={toggleLang}>
              <Icon name="globe" size={15} /> {t('common.lang')}
            </button>
            <button className="icon-btn" onClick={doLogout} aria-label={t('nav.logout')} title={t('nav.logout')}>
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav" aria-label={t('nav.menu')}>
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name="dashboard" size={20} /> {t('nav.dashboard')}
        </NavLink>
        <NavLink to="/gallery" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name="gallery" size={20} /> {t('nav.gallery')}
        </NavLink>
        <NavLink to="/new" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name="plus" size={22} strokeWidth={2.6} /> {t('wiz.title').split(' ')[0]}
        </NavLink>
        <NavLink to="/compare" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name="compare" size={20} /> {t('nav.compare')}
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name="settings" size={20} /> {t('nav.settings')}
        </NavLink>
      </nav>
    </div>
  );
}
