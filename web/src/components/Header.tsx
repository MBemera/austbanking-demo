import { HelpCircle } from "lucide-react";

type HeaderProps = {
  onOpenHelp: () => void;
};

export function Header({ onOpenHelp }: HeaderProps) {
  return (
    <header className="app-header">
      <div>
        <h1>austbanking demo</h1>
      </div>
      <div className="header-actions">
        <button onClick={onOpenHelp} title="Explain how this support copilot works" type="button">
          <HelpCircle size={17} />
          How this works
        </button>
      </div>
    </header>
  );
}
