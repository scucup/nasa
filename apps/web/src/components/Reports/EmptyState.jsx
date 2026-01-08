export function EmptyState({
  searchTerm,
  selectedStatus,
  selectedProject,
  canManageReports,
  onCreateClick,
}) {
  const hasFilters = searchTerm || selectedStatus || selectedProject;

  return (
    <div className="p-8 text-center">
      <svg
        className="mx-auto h-12 w-12 text-gray-400 mb-4"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
        />
      </svg>
      <h3 className="text-lg font-medium text-gray-900 mb-2">
        No reports found
      </h3>
      <p className="text-gray-600">
        {hasFilters
          ? "No reports match your search criteria"
          : "Get started by creating your first project report"}
      </p>
      {canManageReports && !hasFilters && (
        <button
          onClick={onCreateClick}
          className="mt-4 inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-blue-600 bg-blue-100 hover:bg-blue-200"
        >
          Create Report
        </button>
      )}
    </div>
  );
}
