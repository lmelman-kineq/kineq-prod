import { useState, type ReactNode } from 'react'
import type { ConfirmDialogOptions } from '../App'
import ClinicalTabs, { type ClinicalTab } from './ClinicalTabs'
import ConfiguracionGeneral from './ConfiguracionGeneral'
import ConfiguracionUsuarios from './ConfiguracionUsuarios'
import ConfiguracionProfesionales from './ConfiguracionProfesionales'
import ConfiguracionEspecialidades from './ConfiguracionEspecialidades'
import ConfiguracionObrasSociales from './ConfiguracionObrasSociales'
import ConfiguracionReservas from './ConfiguracionReservas'
import PlanSuscripcion from './PlanSuscripcion'

type ConfiguracionPageProps = {
  onRequestConfirm: (dialog: ConfirmDialogOptions) => void
  onProfesionalesChanged?: () => void
  /** Pestaña a abrir al montar (ej. 'plan' desde el aviso de suscripción). */
  tabInicial?: string
  onSuscripcionCambio?: () => void
}

const TABS: ClinicalTab[] = [
  { key: 'general', label: 'General' },
  { key: 'usuarios', label: 'Usuarios' },
  { key: 'profesionales', label: 'Profesionales' },
  { key: 'especialidades', label: 'Especialidades' },
  { key: 'obras-sociales', label: 'Obras sociales' },
  { key: 'reservas', label: 'Reservas online' },
  { key: 'plan', label: 'Plan' },
]

function tabDeUrl() {
  const q = new URLSearchParams(window.location.search)
  return q.has('mp') ? 'reservas' : q.has('suscripcion') ? 'plan' : 'general'
}

export default function ConfiguracionPage({ onRequestConfirm, onProfesionalesChanged, tabInicial, onSuscripcionCambio }: ConfiguracionPageProps) {
  const [activeTab, setActiveTab] = useState(() => tabInicial ?? tabDeUrl())

  const panels: Record<string, ReactNode> = {
    general: <ConfiguracionGeneral />,
    usuarios: <ConfiguracionUsuarios onRequestConfirm={onRequestConfirm} onProfesionalesChanged={onProfesionalesChanged} />,
    profesionales: <ConfiguracionProfesionales onRequestConfirm={onRequestConfirm} onProfesionalesChanged={onProfesionalesChanged} />,
    especialidades: <ConfiguracionEspecialidades onRequestConfirm={onRequestConfirm} />,
    'obras-sociales': <ConfiguracionObrasSociales onRequestConfirm={onRequestConfirm} />,
    // Se monta al abrirla (las pestañas quedan montadas aunque estén ocultas):
    // así trae profesionales y horarios al día, incluidos los recién cargados
    // en la pestaña Profesionales.
    reservas: activeTab === 'reservas' ? <ConfiguracionReservas onVerPlanes={() => setActiveTab('plan')} /> : null,
    plan: activeTab === 'plan' ? <PlanSuscripcion onCambio={onSuscripcionCambio} /> : null,
  }

  return (
    <div className="patients-page">
      <header className="patients-page-header configuracion-page-header">
        <div>
          <p className="breadcrumb">Home / Configuración</p>
          <h1>Configuración</h1>
          <p className="patient-detail-subtitle">Administrá el equipo y los datos operativos de tu consultorio.</p>
        </div>
      </header>

      <div className="patient-detail-card clinical-workspace">
        <ClinicalTabs tabs={TABS} activeKey={activeTab} onChange={setActiveTab} panels={panels} mobileCollapse />
      </div>
    </div>
  )
}
