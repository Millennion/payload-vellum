import React from 'react'

export const metadata = { title: 'Vellum dev site' }

export default function FrontendLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', lineHeight: 1.5, margin: 0 }}>
        {children}
      </body>
    </html>
  )
}
