// ============================================
// API Service
// Version: V2608172
// Purpose: Centralized API communication with JWT token handling
// ============================================

import axios from 'axios';
import tokenService from './tokenService.js';

// Always use relative paths: production serves frontend+API from the same
// origin, and the Vite dev server proxies /api to the backend (vite.config.js).
const API_BASE_URL = '';

// Create axios instance
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request interceptor - Add token to all requests
apiClient.interceptors.request.use(
  (config) => {
    const token = tokenService.getToken();
    if (token && config.url !== '/api/auth/login') {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor - Handle token expiration
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    // Not for the auth calls themselves: a 401 from logout would fire
    // token-expired -> logout -> 401 ... and burn the login rate limit.
    const url = error.config?.url || '';
    if (error.response?.status === 401 && !(url.endsWith('/api/auth/login') || url.endsWith('/api/auth/logout'))) {
      // Token expired or invalid
      tokenService.clearToken();
      // Trigger logout in the app (handled by App.jsx)
      window.dispatchEvent(new CustomEvent('token-expired'));
    }
    return Promise.reject(error);
  }
);

// Most pages call the API with fetch(), which skips the axios interceptor
// above. Same rule for them: a 401 on an API call (stale or expired token,
// e.g. after a server restart) signs the user out with "Session expired".
if (typeof window !== 'undefined' && !window.__faceFetchWrapped) {
  window.__faceFetchWrapped = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await nativeFetch(input, init);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (res.status === 401 && url.includes('/api/') && !url.includes('/api/auth/') && tokenService.getToken()) {
      tokenService.clearToken();
      window.dispatchEvent(new CustomEvent('token-expired'));
    }
    return res;
  };
}

export const apiService = {
  // ===== AUTHENTICATION =====
  login(username, password) {
    return apiClient.post('/api/auth/login', { username, password });
  },

  logout() {
    return apiClient.post('/api/auth/logout');
  },

  verifyToken() {
    return apiClient.post('/api/auth/verify');
  },

  getCurrentUser() {
    return apiClient.get('/api/auth/me');
  },

  // ===== FILE UPLOAD =====
  uploadFile(file) {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/api/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  // ===== CONFIG GENERATION =====
  generateConfigs(data) {
    return apiClient.post('/api/generate/configs', data);
  },

  generateCSV(data) {
    return apiClient.post('/api/generate/csv', data);
  },

  generateAll(data) {
    return apiClient.post('/api/generate/all', data);
  }
};

export default apiService;
