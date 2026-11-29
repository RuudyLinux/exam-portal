import { Award, TrendingUp } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, TabPanel, Tabs } from '../../components/ui';
import { StudentResultsPage } from './StudentResultsPages';
import { StudentProgressPage } from './StudentProgressPages';

/** Results and progress are one place for a student; the tab is bookmarkable. */
export function StudentResultsHub() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'progress' ? 'progress' : 'results';

  return (
    <>
      <PageHeader
        title="My results"
        description="Released results, and how you are doing over time."
      />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams(v === 'progress' ? { tab: 'progress' } : {}, { replace: true })
        }
        items={[
          { value: 'results', label: 'Results', icon: <Award className="h-4 w-4" /> },
          { value: 'progress', label: 'Progress', icon: <TrendingUp className="h-4 w-4" /> },
        ]}
      >
        <TabPanel value="results">
          <StudentResultsPage embedded />
        </TabPanel>
        <TabPanel value="progress">
          <StudentProgressPage embedded />
        </TabPanel>
      </Tabs>
    </>
  );
}
