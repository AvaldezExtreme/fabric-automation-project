import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
// DM Sans is bundled with FACE (no Google Fonts request)
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/700.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
