import { PropsWithChildren } from 'react'
import { ThemeProvider } from './theme/ThemeContext'
import { AuthProvider } from './auth/AuthContext'
import { LanguageProvider } from './i18n/LanguageContext'
import { ActiveEventProvider } from './data/ActiveEventContext'

import './app.scss'

export default function App({ children }: PropsWithChildren) {
  return (
    <LanguageProvider>
      <ThemeProvider>
        <AuthProvider>
          <ActiveEventProvider>{children}</ActiveEventProvider>
        </AuthProvider>
      </ThemeProvider>
    </LanguageProvider>
  )
}
