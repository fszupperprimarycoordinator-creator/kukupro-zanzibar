import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app-context'
import { Button } from '../kit'
import type { SiteModel } from './model'
import type { FarmScene } from './scene'

/** Loads the 3D code when first opened, and hands everything after that to scene.ts. */
export function View3D(p: { model: SiteModel; selected: string | null; inside: boolean; onSelect: (id: string) => void; onFail: (why: 'offline' | 'unsupported') => void }) {
  const { t } = useApp()
  const host = useRef<HTMLDivElement>(null), scene = useRef<FarmScene | null>(null)
  const latest = useRef(p)
  latest.current = p
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let gone = false
    const began = performance.now()
    import('./scene').then(({ createFarmScene }) => {
      if (gone) return
      try {
        scene.current = createFarmScene(host.current!, { select: (id) => latest.current.onSelect(id), lost: () => latest.current.onFail('unsupported') })
        scene.current.update(latest.current.model)
        if (latest.current.selected) scene.current.look(latest.current.selected, latest.current.inside)
      } catch (e) { console.warn('3D is not available', e); return latest.current.onFail('unsupported') }
      host.current!.dataset.readyMs = String(Math.round(performance.now() - began))
      setReady(true)
    }, () => { if (!gone) latest.current.onFail('offline') })
    return () => { gone = true; scene.current?.dispose(); scene.current = null }
  }, [])
  useEffect(() => { scene.current?.update(p.model) }, [p.model])
  useEffect(() => { scene.current?.look(p.selected, p.inside) }, [p.selected, p.inside])
  return <div className="view3d"><div ref={host} className="stage" role="img" aria-label={t('site.view_3d')}>{!ready && <p role="status">{t('site.loading')}</p>}</div>
    <div className="row tools"><Button label={t('site.turn_left')} disabled={!ready} onClick={() => scene.current?.turn(-1)}>⟲</Button><Button label={t('site.turn_right')} disabled={!ready} onClick={() => scene.current?.turn(1)}>⟳</Button><Button label={t('site.closer')} disabled={!ready} onClick={() => scene.current?.zoom(0.7)}>+</Button><Button label={t('site.farther')} disabled={!ready} onClick={() => scene.current?.zoom(1.4)}>−</Button></div>
  </div>
}
