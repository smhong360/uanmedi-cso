import { useEffect, useState } from 'react'
import { signedUrl } from '../lib/data'

export const isImageFile = (name: string) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(name)

/** 공지에 첨부한 이미지를 본문 아래에 바로 보여줘요 (눌러서 크게 보기) */
export default function NoticeImages({ files }: { files: { id: string; file_name: string; storage_path: string }[] }) {
  const imgs = files.filter((f) => isImageFile(f.file_name))
  const [urls, setUrls] = useState<Record<string, string>>({})
  const key = imgs.map((f) => f.id).join(',')
  useEffect(() => {
    let alive = true
    void Promise.all(imgs.map(async (f) => [f.id, await signedUrl('shared-files', f.storage_path)] as const)).then((pairs) => {
      if (alive) setUrls(Object.fromEntries(pairs.filter(([, u]) => u) as [string, string][]))
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!imgs.length) return null
  return (
    <div className="notice-images">
      {imgs.map((f) =>
        urls[f.id] ? (
          <a key={f.id} href={urls[f.id]} target="_blank" rel="noreferrer">
            <img src={urls[f.id]} alt={f.file_name} loading="lazy" />
          </a>
        ) : (
          <div key={f.id} className="muted small">
            {f.file_name} 불러오는 중…
          </div>
        ),
      )}
    </div>
  )
}
