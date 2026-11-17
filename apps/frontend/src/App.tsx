import { useCallback, useState } from 'react';
import { CollectHero } from './features/collect/CollectHero';
import { VehiclesList } from './features/vehicles/VehiclesList';
import { VehicleDrawer } from './features/vehicles/VehicleDrawer';
import { ToolsDrawer } from './features/tools/ToolsDrawer';
import { ActivityDrawer } from './features/activity/ActivityDrawer';
import { MyautoPage } from './features/myauto/MyautoPage';
import { MyLookups } from './features/lookups/MyLookups';
import { AdminPage } from './features/admin/AdminPage';
import { DealersPage } from './features/dealers/DealersPage';
import { Wrench, Activity, Car, Sun, Moon, Refresh } from './ui/icons';
import { useTheme } from './ui/useTheme';
import { useLang } from './ui/lang';
import { useT } from './ui/strings';
import { UserMenu } from './ui/UserMenu';
import { useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';
import { LayoutProvider } from './ui/layout';

export default function App() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedVin, setSelectedVin] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<'vehicles' | 'myauto' | 'dealers' | 'admin'>('vehicles');
  const { theme, toggle } = useTheme();
  const { lang, setLang } = useLang();
  const t = useT();
  const { user, loading, logout, can } = useAuth();

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const doRefresh = useCallback(() => {
    setRefreshing(true);
    refresh();
    window.setTimeout(() => setRefreshing(false), 700);
  }, [refresh]);

  if (loading) {
    return <div className="loginwrap"><span className="spin" /></div>;
  }
  if (!user) return <LoginPage />;

  // Below the auth gate on purpose: fetching the layout needs a token, and
  // mounting the provider above the login page would fire a guaranteed 401 on
  // every visit by a signed-out person.
  return (
    <LayoutProvider>
      <header className="nav">
        <div className="nav-inner">
          <button className="logo" onClick={() => setTab('vehicles')} aria-label="Home">
            <span className="mark"><Car size={17} /></span>
            <span className="brandname">VIN Central</span>
          </button>

          <nav className="tabs">
            <button className={`tab ${tab === 'vehicles' ? 'active' : ''}`} onClick={() => setTab('vehicles')}>{t('navVehicles')}</button>
            <button className={`tab ${tab === 'myauto' ? 'active' : ''}`} onClick={() => setTab('myauto')}>myauto.ge</button>
            {can('superadmin', 'admin', 'expert') && (
              <button className={`tab ${tab === 'dealers' ? 'active' : ''}`} onClick={() => setTab('dealers')}>{lang === 'ka' ? 'დილერები' : 'Dealers'}</button>
            )}
            {can('superadmin', 'admin') && (
              <button className={`tab ${tab === 'admin' ? 'active' : ''}`} onClick={() => setTab('admin')}>{t('navAdmin')}</button>
            )}
          </nav>

          <div className="grow" />

          <div className="iconbar">
            <button className="iconbtn" onClick={doRefresh} title={t('refresh')} aria-label={t('refresh')}>
              <span className={refreshing ? 'spinning' : ''}><Refresh size={17} /></span>
            </button>
            <button className="iconbtn" onClick={() => setToolsOpen(true)} title={t('tools')} aria-label={t('tools')}>
              <Wrench size={17} />
            </button>
            <button className="iconbtn" onClick={() => setActivityOpen(true)} title={t('activity')} aria-label={t('activity')}>
              <Activity size={17} />
            </button>
            {/* The language switch lives beside the other display controls,
                not inside one screen: it changes the whole interface. */}
            <div className="langsw" role="group" aria-label={t('language')}>
              <button className={lang === 'en' ? 'on' : ''} aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}>EN</button>
              <button className={lang === 'ka' ? 'on' : ''} aria-pressed={lang === 'ka'}
                onClick={() => setLang('ka')}>ქარ</button>
            </div>
            <button className="iconbtn" onClick={toggle} title={t('theme')} aria-label={t('theme')}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>

          <span className="nav-divider" />
          <UserMenu />
        </div>
      </header>

      {tab === 'vehicles' ? (
        <main className="container">
          <CollectHero onCollected={(vin) => { refresh(); setSelectedVin(vin); }} />
          <MyLookups key={refreshKey} onSelect={setSelectedVin} />
          <VehiclesList refreshKey={refreshKey} onSelect={setSelectedVin} />
        </main>
      ) : tab === 'myauto' ? (
        <MyautoPage />
      ) : tab === 'dealers' && can('superadmin', 'admin', 'expert') ? (
        <DealersPage />
      ) : (
        <AdminPage onSelectVin={setSelectedVin} />
      )}

      {selectedVin && <VehicleDrawer vin={selectedVin} onClose={() => setSelectedVin(null)} />}
      {toolsOpen && <ToolsDrawer onClose={() => setToolsOpen(false)} onChanged={refresh} />}
      {activityOpen && <ActivityDrawer onClose={() => setActivityOpen(false)} />}
    </LayoutProvider>
  );
}
