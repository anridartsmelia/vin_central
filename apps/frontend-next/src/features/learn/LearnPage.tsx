import { useT } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import AiPage from './AiPage';
import DataSources from './DataSources';
import Glossary from './Glossary';
import HowWeTest from './HowWeTest';
import HowCalculated from './HowCalculated';
import LearnHub from './LearnHub';
import MethodPage from './MethodPage';
import MethodsLibrary from './MethodsLibrary';
import PresenterWalk from './PresenterWalk';
import { LearnShell, useHref } from './common';

/**
 * LEARN (spec 3.2, 4.15-4.20). Owner: WP9.
 * FROZEN SIGNATURE (spec 11.4): default export, no props. Serves #/learn and every
 * #/learn/<sub> route except #/learn/record (TrackRecordPage, WP5); it reads the sub-route
 * with useRoute().
 *
 *   #/learn                       LearnHub        what each screen answers, methods by question, ...
 *   #/learn/methods[/<group>]     MethodsLibrary  every registry card, by question (?family=)
 *   #/learn/method/<card id>      MethodPage      a method sheet as a full page
 *   #/learn/words[/<term id>]     Glossary        searchable (?q=), or one term as a full page
 *   #/learn/term/<term id>        Glossary        the same (spec 5.1 L3 names it this way)
 *   #/learn/test                  HowWeTest
 *   #/learn/calc                  HowCalculated   how every number is calculated (guide.calculations)
 *   #/learn/ai                    AiPage          did the AI beat simpler methods?
 *   #/learn/data                  DataSources
 *   #/learn/walk                  PresenterWalk   ?step=1..6
 */
export default function LearnPage() {
  const { path } = useRoute();
  const [, sub, arg] = path;
  switch (sub) {
    case undefined: return <LearnHub />;
    case 'methods': return <MethodsLibrary group={arg} />;
    case 'method': return arg ? <MethodPage id={arg} /> : <MethodsLibrary />;
    case 'words':
    case 'term': return <Glossary termId={arg} />;
    case 'test': return <HowWeTest />;
    case 'calc': return <HowCalculated />;
    case 'ai': return <AiPage />;
    case 'data': return <DataSources />;
    case 'walk': return <PresenterWalk />;
    default: return <NoSuchPage record={sub === 'record'} />;
  }
}

/** An unknown #/learn/<sub>. (#/learn/record reaches here only if the shell did not map it.) */
function NoSuchPage({ record }: { record: boolean }) {
  const t = useT();
  const href = useHref();
  return (
    <LearnShell page="missing" title={t('This page does not exist')} back={{ path: '/learn', label: t('Learn') }}>
      {record
        ? <p><a className="dl-link" href={href('/learn/record')}>{t('Open the Track record')}</a></p>
        : <p>{t('The link may be old. Everything about how the app works starts from the Learn page.')}</p>}
    </LearnShell>
  );
}
