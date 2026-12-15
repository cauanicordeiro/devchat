// services/api.js - Cliente REST (axios) com token JWT
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5002';

const api = axios.create({ baseURL: API_URL, timeout: 12000 });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('devchat:token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export { API_URL };
export default api;
