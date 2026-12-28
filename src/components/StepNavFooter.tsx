import type { LodgingMode, TabId } from '../types/optimizer';
import { getNextStep, getPrevStep } from '../utils/stepNavigation';

interface StepNavFooterProps {
  currentTab: TabId;
  lodgingMode: LodgingMode;
  onGoToTab: (tab: TabId) => void;
}

export function StepNavFooter({ currentTab, lodgingMode, onGoToTab }: StepNavFooterProps) {
  const prev = getPrevStep(currentTab, lodgingMode);
  const next = getNextStep(currentTab, lodgingMode);

  if (!prev && !next) return null;

  const navigate = (tab: TabId) => {
    onGoToTab(tab);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <nav className="step-nav-footer no-print" aria-label="Step navigation">
      <div>
        {prev ? (
          <button
            id={`btn-step-back-${currentTab}`}
            type="button"
            className="btn step-nav-btn"
            onClick={() => navigate(prev.tab)}
          >
            ← {prev.label}
          </button>
        ) : null}
      </div>

      <div>
        {next ? (
          <button
            id={`btn-step-next-${currentTab}`}
            type="button"
            className="btn btn-primary step-nav-btn"
            onClick={() => navigate(next.tab)}
          >
            {next.label} →
          </button>
        ) : null}
      </div>
    </nav>
  );
}
