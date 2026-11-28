import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyBrand, getAppConfig } from './brand'
import './styles.css'

applyBrand(getAppConfig().brand)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
)
