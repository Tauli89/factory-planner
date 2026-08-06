import { createContext, useContext, useState, useCallback } from 'react';

const TechtreeContext = createContext(null);

const LS_MODUS     = 'factoryplanner_techtree_modus_v1';
const LS_MASCHINEN = 'factoryplanner_globale_maschinen_v1';

export function TechtreeProvider({ children }) {
  const [techtreeModus, setTechtreeModusState] = useState(() => {
    try {
      const raw = localStorage.getItem(LS_MODUS);
      return raw === null ? true : JSON.parse(raw);
    } catch { return true; }
  });

  const [globaleMaschinen, setGlobaleMaschinenState] = useState(() => {
    try {
      const raw = localStorage.getItem(LS_MASCHINEN);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  });

  const setTechtreeModus = (val) => {
    setTechtreeModusState(val);
    try { localStorage.setItem(LS_MODUS, JSON.stringify(val)); } catch { /* ignore */ }
  };

  const setGlobaleMaschine = (maschinenType, maschinenId) => {
    setGlobaleMaschinenState(prev => {
      const next = { ...prev, [maschinenType]: maschinenId };
      try { localStorage.setItem(LS_MASCHINEN, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  // Beim Laden eines geteilten Plans: die globale Wahl komplett ersetzen.
  const setzeGlobaleMaschinen = useCallback((map) => {
    const next = { ...(map ?? {}) };
    setGlobaleMaschinenState(next);
    try { localStorage.setItem(LS_MASCHINEN, JSON.stringify(next)); } catch { /* ignore */ }
  }, []);

  return (
    <TechtreeContext.Provider value={{ techtreeModus, setTechtreeModus, globaleMaschinen, setGlobaleMaschine, setzeGlobaleMaschinen }}>
      {children}
    </TechtreeContext.Provider>
  );
}

export const useTechtree = () => useContext(TechtreeContext);
