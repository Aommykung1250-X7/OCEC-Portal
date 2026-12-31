import { getRegistrationOptions } from './registrationOptions.js';
import { ExamRounds, HomeHelpCard, HomeHero, Journey } from "./HomeSections.jsx";

export function LandingPage({
  navigate,
  onStartApplication,
  resultPublished,
  examCatalog = [],
  finalYears = null,
  competitionCatalog = [],
  catalogError,
  catalogLoaded = true,
  today,
}) {
  const openExams = examCatalog.filter((exam) => exam.isOpen);
  const featuredExam = openExams[0]
    || examCatalog.find((exam) => exam.competitionId === "timo")
    || examCatalog[0]
    || null;
  const featuredCompetition = featuredExam
    ? competitionCatalog.find((item) => item.id === featuredExam.competitionId)
    : competitionCatalog[0] || null;

  return (
    <>
      <HomeHero
        options={getRegistrationOptions(catalogLoaded && !catalogError ? examCatalog : [], finalYears)}
        catalogError={catalogError}
        featuredExam={featuredExam}
        featuredCompetition={featuredCompetition}
        catalogLoaded={catalogLoaded}
        onStartApplication={onStartApplication}
        onLookup={() => navigate("check-status")}
        navigate={navigate}
      />
      <ExamRounds
        today={today}
        examCatalog={examCatalog}
        competitionCatalog={competitionCatalog}
        catalogLoaded={catalogLoaded}
        resultPublished={resultPublished}
        navigate={navigate}
        onStartApplication={onStartApplication}
      />
      <Journey navigate={navigate} />
      <HomeHelpCard />
    </>
  );
}
