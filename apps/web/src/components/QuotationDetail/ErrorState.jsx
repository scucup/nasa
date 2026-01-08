import { Header } from "./Header";

export function ErrorState({ error, userProfile }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <Header userProfile={userProfile} />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="bg-red-50 border border-red-200 rounded-lg p-8 text-center">
          <svg
            className="mx-auto h-12 w-12 text-red-400 mb-4"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          <h3 className="text-lg font-medium text-red-900 mb-2">
            {error || "Quotation not found"}
          </h3>
          <a
            href="/quotations"
            className="text-blue-600 hover:text-blue-700 font-medium"
          >
            Back to Quotations
          </a>
        </div>
      </div>
    </div>
  );
}
