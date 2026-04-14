import { useCallback, useRef } from 'react';
import { useDropzone } from 'react-dropzone';

function filterPdfs(files) {
  return Array.from(files).filter(
    (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
  );
}

/**
 * FileDropZone
 *
 * Props:
 *  onFilesAccepted(files)            – called for individual file drops / clicks
 *  onFolderAccepted(folderName, files) – called when a folder is selected
 *  onFileRemoved(index)              – called when individual file X is clicked
 *  multiple      – allow multiple files (default true)
 *  allowFolder   – show "Upload Entire Folder" button (default false)
 *  files         – File[] to render in the list (for individual mode)
 */
export default function FileDropZone({
  onFilesAccepted,
  onFolderAccepted,
  onFileRemoved,
  multiple = true,
  allowFolder = false,
  label,
  sublabel,
  files = [],
}) {
  const folderInputRef = useRef(null);

  const onDrop = useCallback(
    (accepted) => {
      const pdfs = filterPdfs(accepted);
      if (pdfs.length) onFilesAccepted(multiple ? pdfs : [pdfs[0]]);
    },
    [onFilesAccepted, multiple]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    multiple,
    useFsAccessApi: false,
  });

  const handleFolderSelect = useCallback(
    (e) => {
      const allFiles = Array.from(e.target.files || []);
      const pdfs = filterPdfs(allFiles);
      if (!pdfs.length) { e.target.value = ''; return; }

      // Derive folder name from the first file's webkitRelativePath
      const folderName =
        pdfs[0].webkitRelativePath?.split('/')[0] ||
        `Folder (${pdfs.length} PDFs)`;

      if (onFolderAccepted) {
        onFolderAccepted(folderName, pdfs);
      } else {
        onFilesAccepted(pdfs);
      }
      e.target.value = '';
    },
    [onFolderAccepted, onFilesAccepted]
  );

  return (
    <div>
      {/* Drop area */}
      <div
        {...getRootProps()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 transition-colors ${
          isDragActive
            ? 'border-primary-400 bg-primary-50'
            : 'border-gray-300 bg-gray-50 hover:border-primary-300 hover:bg-primary-50/50'
        }`}
      >
        <input {...getInputProps()} />
        <svg
          className={`mb-3 h-10 w-10 ${isDragActive ? 'text-primary-500' : 'text-gray-400'}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.338-2.32 3.75 3.75 0 013.57 4.07A4.5 4.5 0 0118.75 19.5H6.75z"
          />
        </svg>
        <p className="text-sm font-medium text-gray-700">{label}</p>
        <p className="mt-1 text-xs text-gray-400">{sublabel}</p>
      </div>

      {/* Folder upload button */}
      {allowFolder && (
        <>
          <input
            ref={folderInputRef}
            type="file"
            className="hidden"
            onChange={handleFolderSelect}
            webkitdirectory=""
            directory=""
            multiple
          />
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
            </svg>
            Upload Entire Folder
          </button>
        </>
      )}

      {/* Individual file list (used for reference file & individual drops) */}
      {files.length > 0 && (
        <ul className="mt-3 max-h-52 space-y-1 overflow-y-auto">
          {files.map((file, i) => (
            <li
              key={`${file.name}-${file.size}-${i}`}
              className="flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700"
            >
              <svg className="h-4 w-4 shrink-0 text-red-500" fill="currentColor" viewBox="0 0 20 20">
                <path d="M4 18h12a2 2 0 002-2V6l-4-4H4a2 2 0 00-2 2v12a2 2 0 002 2zm8-14l4 4h-4V4z" />
              </svg>
              <span className="flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-xs text-gray-400">{(file.size / 1024).toFixed(0)} KB</span>
              {onFileRemoved && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onFileRemoved(i); }}
                  className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-red-500"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
