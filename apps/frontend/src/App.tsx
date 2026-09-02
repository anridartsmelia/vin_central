import { useCallback, useState } from 'react';
import { CollectHero } from './features/collect/CollectHero';
import { VehiclesList } from './features/vehicles/VehiclesList';
import { VehicleDrawer } from './features/vehicles/VehicleDrawer';
import { ToolsDrawer } from './features/tools/ToolsDrawer';
import { ActivityDrawer } from './features/activity/ActivityDrawer';
import { MyautoPage } from './features/myauto/MyautoPage';
import { MyLookups } from './features/lookups/MyLookups';
import { AdminPage } from './features/admin/AdminPage';
import { Wrench, Activity, Car, Sun, Moon, Refresh } from './ui/icons';
import { useTheme } from './ui/useTheme';
import { UserMenu } from './ui/UserMenu';
import { useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';

export default function App() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedVin, setSelectedVin] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<'vehicles' | 'myauto' | 'admin'>('vehicles');
  const { theme, toggle } = useTheme();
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

  return (
    <>
      <header className="nav">
        <div className="nav-inner">
          <button className="logo" onClick={() => setTab('vehicles')} aria-label="Home">
            <span className="mark"><Car size={17} /></span>
            <span className="brandname">VIN Central</span>
          </button>

          <nav className="tabs">
            <button className={`tab ${tab === 'vehicles' ? 'active' : ''}`} onClick={() => setTab('vehicles')}>Vehicles</button>
            <button className={`tab ${tab === 'myauto' ? 'active' : ''}`} onClick={() => setTab('myauto')}>myauto.ge</button>
            {can('superadmin', 'admin') && (
              <button className={`tab ${tab === 'admin' ? 'active' : ''}`} onClick={() => setTab('admin')}>Admin</button>
            )}
          </nav>

          <div className="grow" />

          <div className="iconbar">
            <button className="iconbtn" onClick={doRefresh} title="Refresh data" aria-label="Refresh data">
              <span className={refreshing ? 'spinning' : ''}><Refresh size={17} /></span>
            </button>
            <button className="iconbtn" onClick={() => setToolsOpen(true)} title="Tools" aria-label="Tools">
              <Wrench size={17} />
            </button>
            <button className="iconbtn" onClick={() => setActivityOpen(true)} title="Activity" aria-label="Activity">
              <Activity size={17} />
            </button>
            <button className="iconbtn" onClick={toggle} title="Light / dark" aria-label="Toggle light or dark theme">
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
      ) : (
        <AdminPage onSelectVin={setSelectedVin} />
      )}

      {selectedVin && <VehicleDrawer vin={selectedVin} onClose={() => setSelectedVin(null)} />}
      {toolsOpen && <ToolsDrawer onClose={() => setToolsOpen(false)} onChanged={refresh} />}
      {activityOpen && <ActivityDrawer onClose={() => setActivityOpen(false)} />}
    </>
  );
}
