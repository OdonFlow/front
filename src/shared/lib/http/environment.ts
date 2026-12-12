// The simulator is opt-in and cannot be enabled in a production build.
export const mockApiEnabled = import.meta.env.DEV && import.meta.env.VITE_USE_MOCK_API === 'true';
