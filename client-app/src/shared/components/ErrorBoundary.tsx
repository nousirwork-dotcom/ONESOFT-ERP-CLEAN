import { cn } from "@/shared/lib/utils";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, ReactNode } from "react";
import ApplicationExitGuard from "./ApplicationExitGuard";
import { reportText } from "@/shared/lib/errorReport";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center min-h-screen p-8 bg-background">
          <ApplicationExitGuard />
          <div className="flex flex-col items-center w-full max-w-2xl p-8">
            <AlertTriangle
              size={48}
              className="text-destructive mb-6 flex-shrink-0"
            />

            <h2 className="text-xl mb-4">تعذر عرض هذه الشاشة بسبب خطأ غير متوقع.</h2>
            <p className="mb-4 text-sm text-muted-foreground">انسخ التفاصيل وأرسلها إلى الدعم الفني، ثم أعد تحميل البرنامج.</p>

            <div className="p-4 w-full rounded bg-muted overflow-auto mb-6">
              <pre className="text-sm text-muted-foreground whitespace-break-spaces">
                {this.state.error?.stack}
              </pre>
            </div>

            <button
              onClick={() => window.location.reload()}
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-lg",
                "bg-primary text-primary-foreground",
                "hover:opacity-90 cursor-pointer"
              )}
            >
              <RotateCcw size={16} />
              إعادة تحميل البرنامج
            </button>
            <button type="button" className="mt-3 text-sm text-primary underline" onClick={() => { const text = reportText({ title: "تعذر عرض الشاشة", message: this.state.error?.message ?? "", where: "واجهة البرنامج", stack: this.state.error?.stack, at: new Date() }); void navigator.clipboard?.writeText(text).catch(() => undefined); }}>نسخ التفاصيل</button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
