import { Link, Route, Routes, useParams } from 'react-router-dom'
import HomePage from './pages/HomePage'
import ExplorerPage from './pages/ExplorerPage'

function ExplorerRoute() {
  const { repoId, analysisId } = useParams()
  return (
    <ExplorerPage
      key={`${repoId}/${analysisId}`}
      repoId={repoId}
      analysisId={analysisId}
    />
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route
        path="/repositories/:repoId/analyses/:analysisId"
        element={<ExplorerRoute />}
      />
      <Route path="*" element={<Link to="/">Open repository explorer</Link>} />
    </Routes>
  )
}