// frontend/src/App.jsx (combined UI)
import React, { useEffect, useState } from 'react'
import axios from 'axios'
import RocketRow from './components/RocketRow'
import SignalRow from './components/SignalRow'
import CheckoutButton from './components/CheckoutButton'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000'

export default function App(){
  const [tab, setTab] = useState('rocket') // 'rocket' or 'signal'
  const [email, setEmail] = useState('tester@example.com')
  const [data, setData] = useState([])
  const [loading, setLoading] = useState(false)
  const [paidView, setPaidView] = useState(false)

  useEffect(()=> { load() }, [tab])

  async function load(){
    setLoading(true)
    try {
      const resp = await axios.get(`${API_BASE}/api/signals/top`, { params: { email } })
      setPaidView(resp.data.paid || false)
      setData(resp.data.data || [])
    } catch(e){ console.error(e) }
    setLoading(false)
  }

  return (
    <div className="min-h-screen p-6 bg-slate-50">
      <header className="max-w-5xl mx-auto flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Rocket Signal</h1>
          <p className="text-slate-600">Rocket Spotter + Signal Scout — combined signals & alerts</p>
        </div>
        <div className="flex items-center gap-3">
          <input className="border p-2 rounded" value={email} onChange={e=>setEmail(e.target.value)} />
          <CheckoutButton email={email} />
        </div>
      </header>

      <main className="max-w-5xl mx-auto mt-6">
        <nav className="flex gap-3 mb-4">
          <button onClick={()=>setTab('rocket')} className={`px-3 py-2 rounded ${tab==='rocket'?'bg-indigo-600 text-white':''}`}>Rocket Spotter</button>
          <button onClick={()=>setTab('signal')} className={`px-3 py-2 rounded ${tab==='signal'?'bg-indigo-600 text-white':''}`}>Signal Scout</button>
        </nav>

        { loading ? <div>Loading…</div> : (
          <div className="space-y-3">
            { data.length === 0 ? <div>No signals yet — run worker</div> : (
              tab === 'rocket' ? data.map(d => <RocketRow key={d.coin_id} coin={d} paid={paidView} />) 
                              : data.map(d => <SignalRow key={d.coin_id} coin={d} paid={paidView} />)
            )}
          </div>
        )}
      </main>
    </div>
  )
}
