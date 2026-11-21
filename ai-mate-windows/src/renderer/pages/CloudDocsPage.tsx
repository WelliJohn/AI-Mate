import { PageHeader } from '../components/ui'
import CloudDocsPanel from '../components/skills/CloudDocsPanel'

interface Props {
  notify: (message: string, error?: boolean) => void
}

export default function CloudDocsPage({ notify }: Props) {
  return <div className="page-container">
    <PageHeader eyebrow="CLOUD DOCS" title="云文档" description="浏览和管理你的个人云文档：在线预览、上传、移动与删除。" />
    <CloudDocsPanel notify={notify} />
  </div>
}
