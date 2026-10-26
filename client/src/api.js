import axios from "axios";
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});
api.interceptors.response.use(
  (r) => r.data,
  (r) =>
    Promise.reject(
      new Error(
        r.response?.data?.message ||
          "The service could not be reached. Check that the API is running.",
      ),
    ),
);
