import { createRoot } from 'react-dom/client'
import Host from './host/Host'
import Phone from './phone/Phone'
import './styles.css'

const isPhone = location.pathname.endsWith('/join')
createRoot(document.getElementById('root')!).render(isPhone ? <Phone /> : <Host />)
