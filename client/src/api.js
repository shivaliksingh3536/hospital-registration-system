import axios from "axios";
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});
api.interceptors.response.use(
  (r) => r.data,
  (r) => {
    const error = new Error(
      r.response?.data?.message ||
        "The service could not be reached. Check that the API is running.",
    );
    error.status = r.response?.status;
    error.code = r.response?.data?.code;
    return Promise.reject(error);
  },
);
