import { createContext, useCallback, useContext, useState, useEffect } from 'react';
import { api, getSession, onSessionEnded, saveSession } from '../services/api';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  const startSession = useCallback((session) => {
    saveSession(session);
    setUser(session);
    setNotice('');
  }, []);

  const logout = useCallback(() => {
    saveSession(null);
    setUser(null);
  }, []);

  useEffect(
    () =>
      onSessionEnded(() => {
        logout();
        setNotice('Your session has ended. Sign in again.');
      }),
    [logout]
  );

  // What the browser has stored is only a claim, so the server confirms it and says what the
  // name and role are now.
  useEffect(() => {
    let ignore = false;
    const checkSession = async () => {
      const session = getSession();
      if (!session?.token) {
        saveSession(null);
      } else {
        try {
          const profile = await api('/api/auth/profile');
          if (!ignore) startSession({ ...session, ...profile });
        } catch (error) {
          // The server refused the login: onSessionEnded has dealt with it. Any other failure
          // says nothing about the login, so it is kept and the dashboard shows the problem.
          if (!ignore && error.status !== 401) setUser(session);
        }
      }
      if (!ignore) setLoading(false);
    };
    checkSession();
    return () => {
      ignore = true;
    };
  }, [startSession]);

  const enter = async (path, body) => {
    try {
      startSession(await api(path, { method: 'POST', body, anonymous: true }));
      return { success: true };
    } catch (error) {
      return { success: false, message: error.status ? error.message : 'Cannot reach the server. Try again shortly.' };
    }
  };

  const login = (email, password) => enter('/api/auth/login', { email, password });
  const register = (name, email, password) => enter('/api/auth/register', { name, email, password });

  return (
    <AuthContext.Provider value={{ user, login, register, logout, loading, notice }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
