import { useCallback, useState } from 'react';
import { CollectHero } from './features/collect/CollectHero';
import { VehiclesList } from './features/vehicles/VehiclesList';
import { VehicleDrawer } from './features/vehicles/VehicleDrawer';
import { ToolsDrawer } from './features/tools/ToolsDrawer';
import { ActivityDrawer } from './features/activity/ActivityDrawer';
import { Wrench, Activity, Car, Sun, Moon, Refresh } from './ui/icons';
import { useTheme } from './ui/useTheme';

export default function App() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedVin, setSelectedVin] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { theme, toggle } = useTheme();

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const doRefresh = useCallback(() => {
    setRefreshing(true);
    refresh();
    window.setTimeout(() => setRefreshing(false), 700);
  }, [refresh]);

  return (
    <>
      <header className="nav">
        <div className="nav-inner">
          <div className="logo">
            <span className="mark"><Car size={18} /></span>
            <span className="brandname">VIN Central</span>
          </div>
          <div className="grow" />
          <nav className="nav-actions">
            <button className="navbtn" onClick={doRefresh} title="Refresh data">
              <span className={refreshing ? 'spinning' : ''}><Refresh size={17} /></span>
              <span className="navlbl">Refresh</span>
            </button>
            <button className="navbtn" onClick={() => setToolsOpen(true)}>
              <Wrench size={17} /><span className="navlbl">Tools</span>
            </button>
            <button className="navbtn" onClick={() => setActivityOpen(true)}>
              <Activity size={17} /><span className="navlbl">Activity</span>
            </button>
            <button className="navbtn icononly" onClick={toggle} aria-label="Toggle light/dark">
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </nav>
        </div>
      </header>

      <main className="container">
        <CollectHero onCollected={(vin) => { refresh(); setSelectedVin(vin); }} />
        <VehiclesList refreshKey={refreshKey} onSelect={setSelectedVin} />
      </main>

      {selectedVin && <VehicleDrawer vin={selectedVin} onClose={() => setSelectedVin(null)} />}
      {toolsOpen && <ToolsDrawer onClose={() => setToolsOpen(false)} onChanged={refresh} />}
      {activityOpen && <ActivityDrawer onClose={() => setActivityOpen(false)} />}
    </>
  );
}
