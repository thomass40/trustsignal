import React from 'react'
export default function RocketRow({ coin, paid }) {
  const score = Math.round(coin.rocket_score || coin.combined_score || 0)
  return (
    <div className="p-3 bg-white rounded shadow flex justify-between items-center">
      <div>
        <div className="font-semibold">{coin.name} <span className="text-sm text-slate-500">({coin.symbol})</span></div>
        <div className="text-sm text-slate-500">Rocket Score: {score} • Combined: {Math.round(coin.combined_score||0)}</div>
        { paid && coin.raw && (
          <div className="text-xs text-slate-600 mt-2">Explainers: {coin.raw && JSON.stringify({ rocket_score: coin.rocket_score, composite: coin.composite_score })}</div>
        )}
      </div>
      <div>
        <div className={`px-2 py-1 rounded ${score>80?'bg-green-600 text-white': score>60?'bg-yellow-500 text-white':'bg-gray-200'}`}>{score}</div>
      </div>
    </div>
  )
}
