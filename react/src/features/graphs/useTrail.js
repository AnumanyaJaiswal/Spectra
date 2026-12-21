import { useState } from 'react'

// Only keep small navigation records, never graph responses or source code.
export function useTrail(initial) {
  const [steps, setSteps] = useState([initial])
  const state = steps.at(-1)
  function push(next) {
    setSteps(old => {
      const last = old.at(-1)
      if (JSON.stringify(last) === JSON.stringify(next)) return old
      return [...old.slice(-49), next]
    })
  }
  return {
    state, push, canBack: steps.length > 1,
    back: () => setSteps(old => old.length > 1 ? old.slice(0,-1) : old),
    clear: next => setSteps([next]),
  }
}
