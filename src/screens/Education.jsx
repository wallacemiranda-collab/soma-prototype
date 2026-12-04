import { ExternalLink, Search, Youtube } from 'lucide-react'
import { useState } from 'react'
import AppHeader from '../components/AppHeader'
import EatingBehaviorReflection from '../components/EatingBehaviorReflection'
import ExternalQuestionnaireCard from '../components/ExternalQuestionnaireCard'
import { externalPrivacyNotice } from '../components/ExternalToolCard'
import MetabolicCard from '../components/MetabolicCard'
import { glp1EducationVideos, glp1TreatmentVisible } from '../config/phase10.js'

const channel = 'https://www.youtube.com/@WallaceMiranda'
const topics = [
  {
    title: 'Sono e descanso',
    query: 'sono',
    description: 'Explore os conteúdos sobre sono no canal.',
  },
  {
    title: 'Alimentação',
    query: 'alimentação',
    description: 'Encontre conversas sobre alimentação e rotina.',
  },
  {
    title: 'Metabolismo e diabetes',
    query: 'diabetes',
    description:
      'Conheça os temas de endocrinologia abordados pelo Dr. Wallace.',
  },
]

export default function Education() {
  const [query, setQuery] = useState('')
  const visible = topics.filter((topic) =>
    topic.title
      .toLocaleLowerCase('pt-BR')
      .includes(query.trim().toLocaleLowerCase('pt-BR')),
  )
  return (
    <>
      <AppHeader
        title="Educação"
        subtitle="Aprenda com o Dr. Wallace Miranda"
        simple
      />
      <label className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-card">
        <Search size={20} className="text-soma-500" />
        <input
          aria-label="Buscar assuntos"
          placeholder="Buscar assuntos"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <MetabolicCard emphasis className="mt-5">
        <Youtube size={32} className="text-soma-200" />
        <h2 className="mt-4 text-xl font-semibold">
          Wallace Miranda no YouTube
        </h2>
        <p className="mt-3 text-sm leading-6 text-soma-100">
          Vídeos e entrevistas para ampliar suas conversas sobre saúde. Os
          conteúdos não substituem uma avaliação individual.
        </p>
        <a
          href={channel}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 font-semibold text-soma-800"
        >
          Acessar canal
          <ExternalLink size={16} />
        </a>
      </MetabolicCard>
      <h2 className="mb-4 mt-7 text-lg font-semibold">Explorar assuntos</h2>
      <div className="space-y-3">
        {visible.map((topic) => (
          <MetabolicCard key={topic.query}>
            <h3 className="font-semibold">{topic.title}</h3>
            <p className="mt-2 text-sm text-soma-600">{topic.description}</p>
            <a
              href={`${channel}/search?query=${encodeURIComponent(topic.query)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-soma-600"
            >
              Explorar no YouTube
              <ExternalLink size={15} />
            </a>
          </MetabolicCard>
        ))}
      </div>
      {!visible.length && (
        <MetabolicCard>
          <p className="text-sm text-soma-600">
            Não encontramos esse assunto na lista. Você pode buscar diretamente
            no canal.
          </p>
          <a
            href={`${channel}/search?query=${encodeURIComponent(query.trim())}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-block font-semibold text-soma-600"
          >
            Buscar no canal
          </a>
        </MetabolicCard>
      )}
      <section className="mt-8 space-y-4" aria-labelledby="eating-behavior-title">
        <div>
          <h2
            id="eating-behavior-title"
            className="text-lg font-semibold text-soma-900"
          >
            Comportamento alimentar
          </h2>
          <p className="mt-1 text-sm leading-6 text-soma-600">
            Conheça alguns padrões e use as perguntas para refletir, sem
            rótulos ou julgamentos.
          </p>
        </div>
        <p className="text-xs leading-5 text-soma-600">
          {externalPrivacyNotice}
        </p>
        <ExternalQuestionnaireCard
          title="Fenótipos do comportamento alimentar (EFCA)"
          description="A EFCA é uma escala externa. O site pode solicitar um código de acesso; o Endo + não reproduz as perguntas nem calcula o resultado."
          href="https://comportamientoalimentario.com/"
          linkLabel="Acessar plataforma externa da EFCA"
        />
        <EatingBehaviorReflection />
      </section>
      {glp1TreatmentVisible && (
        <section className="mt-8" aria-labelledby="glp1-education-title">
          <h2 id="glp1-education-title" className="text-lg font-semibold text-soma-900">
            Obesidade é uma doença crônica: o que esperar do tratamento
          </h2>
          <p className="mt-2 text-sm leading-6 text-soma-600">
            Trilha educativa do canal Wallace Miranda. Os vídeos específicos ainda serão escolhidos pelo responsável clínico.
          </p>
          {glp1EducationVideos.length ? (
            <div className="mt-3 space-y-3">
              {glp1EducationVideos.map(({ id, title }) => (
                <MetabolicCard key={id}>
                  <h3 className="font-semibold">{title}</h3>
                  <a className="mt-3 inline-block py-2 font-semibold text-soma-700" href={`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">Abrir no YouTube</a>
                </MetabolicCard>
              ))}
            </div>
          ) : (
            <MetabolicCard className="mt-3"><p className="text-sm text-soma-600">Trilha preparada; aguardando a seleção de 4 a 6 vídeos pelo Dr. Wallace.</p></MetabolicCard>
          )}
        </section>
      )}
    </>
  )
}
