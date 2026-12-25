'use client';

import React, { useState } from 'react';
import {
  CANONICAL_ALLERGENS,
  DIET_TYPES,
  SUPPORTED_CITIES,
  type UserDiet,
} from '@twiggy/shared';
import {
  CheckCircle2,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { formatApiErrorMessage } from '@/lib/mcp-parsers';
import type { UserProfile } from '@/types/twiggy';
import { FssaiBadge } from './chat/FssaiBadge';

interface AuthGateProps {
  apiBase: string;
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthGate({ apiBase, onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<'sandbox' | 'login' | 'signup'>('sandbox');
  const [email, setEmail] = useState('demo@twiggy.dev');
  const [password, setPassword] = useState('password123');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<UserDiet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budgetInput, setBudgetInput] = useState('500');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleDemoLogin() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'demo@twiggy.dev',
          password: 'password123',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(formatApiErrorMessage(data, 'Demo login failed'));
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const parsedBudget = Math.round(Number(budgetInput));
    if (
      mode !== 'login' &&
      (!Number.isFinite(parsedBudget) || parsedBudget < 50 || parsedBudget > 100000)
    ) {
      setError('Budget must be an integer between ₹50 and ₹1,00,000.');
      setLoading(false);
      return;
    }

    try {
      if (mode === 'sandbox') {
        const res = await fetch(`${apiBase}/api/eval/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ city, diet, allergens, budget: parsedBudget }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(formatApiErrorMessage(data, 'Failed to create token'));
        onAuthenticated(data.token, data.user);
      } else if (mode === 'login') {
        const res = await fetch(`${apiBase}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(formatApiErrorMessage(data, 'Invalid credentials'));
        onAuthenticated(data.token, data.user);
      } else {
        const res = await fetch(`${apiBase}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            name: name.trim() || undefined,
            city,
            diet,
            allergens,
            budget: parsedBudget,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(formatApiErrorMessage(data, 'Signup failed'));
        onAuthenticated(data.token, data.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-4 bg-[radial-gradient(ellipse_at_top,_rgba(252,128,25,0.14),_transparent_55%)]">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-[1fr_1.15fr] rounded-3xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        {/* Left Brand / Onboarding Pitch */}
        <div className="bg-gradient-to-br from-[#FFF7ED] via-white to-[#FFEDD5]/50 p-6 md:p-8 flex flex-col justify-between border-b md:border-b-0 md:border-r border-slate-200">
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white flex items-center justify-center shadow-sm">
                <UtensilsCrossed className="w-5 h-5" />
              </div>
              <div>
                <div className="text-lg font-extrabold tracking-tight text-slate-900 leading-none">
                  Twiggy Genie
                </div>
                <div className="text-[11px] font-semibold text-[#C2410C] mt-1">
                  MCP Commerce + AI Concierge
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-extrabold text-slate-900 leading-tight">
                Cravings solved with{' '}
                <span className="text-[#FF5200]">code-level safety</span>.
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                Genie connects to Twiggy&apos;s Streamable HTTP MCP server using your personal Bearer token—combining warm food discovery with transparent tool execution, guardrails, and live SSE tracking.
              </p>
            </div>

            <div className="space-y-2.5 pt-1">
              {[
                {
                  title: 'Deterministic M5 Guardrails',
                  desc: 'Veg, Jain, Egg & Allergen checks enforced in MCP code before cart mutations.',
                },
                {
                  title: 'Inspectable MCP Tool Traces',
                  desc: 'View live latency, JSON inputs/outputs, and safety blocks inline in chat.',
                },
                {
                  title: 'Real-Time SSE Order Tracker',
                  desc: '5-stage live progress from Placed to Delivered with instant cancellation window.',
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="flex items-start gap-2.5 rounded-xl bg-white/80 border border-orange-100 p-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-snug">
                      {item.desc}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-5 flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
            6 cities • 120 restaurants • 3,000 dishes
          </div>
        </div>

        {/* Right Auth & Constraints Form */}
        <div className="p-6 md:p-7 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#FC8019]">
                <Sparkles className="w-3.5 h-3.5" />
                Set Your Constraints
              </div>
              <h2 className="text-lg font-bold text-slate-900">
                Launch Genie Workspace
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100/80 text-xs font-bold transition-colors"
          >
            <Zap className="w-4 h-4 text-[#16A34A]" />
            1-Click Demo Account (Bengaluru • Veg • No Peanut • History)
          </button>

          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-xs">
            {(
              [
                ['sandbox', 'Quick Sandbox'],
                ['login', 'Email Login'],
                ['signup', 'Sign Up'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  setError(null);
                }}
                className={`py-2 rounded-lg font-semibold transition-colors ${
                  mode === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
            {mode !== 'sandbox' && (
              <>
                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Name
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Aarav"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
                  />
                </div>
              </>
            )}

            {mode !== 'login' && (
              <>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      City
                    </label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-slate-900 text-xs focus:outline-none focus:border-[#FC8019]"
                    >
                      {SUPPORTED_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Diet
                    </label>
                    <div className="relative">
                      <select
                        value={diet}
                        onChange={(e) => setDiet(e.target.value as UserDiet)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-slate-900 text-xs focus:outline-none focus:border-[#FC8019]"
                      >
                        {DIET_TYPES.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Budget (₹)
                    </label>
                    <input
                      type="number"
                      value={budgetInput}
                      min={50}
                      max={100000}
                      step={1}
                      onChange={(e) => setBudgetInput(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-slate-900 text-xs focus:outline-none focus:border-[#FC8019]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Allergens to block
                    </label>
                    <FssaiBadge
                      dietType={diet}
                      isJain={diet === 'jain'}
                      showLabel
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CANONICAL_ALLERGENS.map((item) => {
                      const selected = allergens.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => toggleAllergen(item)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                            selected
                              ? 'bg-rose-50 border-rose-300 text-rose-700'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {selected ? '✕ ' : ''}
                          {item.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 text-white font-bold shadow-sm disabled:opacity-50 transition-all"
            >
              {loading
                ? 'Connecting...'
                : mode === 'sandbox'
                  ? 'Launch Sandbox Session (/api/eval/token)'
                  : mode === 'login'
                    ? 'Sign In to Genie'
                    : 'Create Account & Start'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
