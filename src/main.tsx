import { createRoot } from 'react-dom/client'
import Host from './host/Host'
import Phone from './phone/Phone'
import './styles.css'

const isPhone = location.pathname.startsWith('/join')
createRoot(document.getElementById('root')!).render(isPhone ? <Phone /> : <Host />)
