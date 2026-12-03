import { CustomsConnectionPage } from '../components/CustomsConnectionPage';
import { saveCredential, testConnection, useCustomsConnection } from './customsConnection';

export default function DemoCustomsConnectionPage() {
  const saved = useCustomsConnection();
  return (
    <CustomsConnectionPage
      saved={saved}
      onSave={(provider, apiKey) => saveCredential(provider, apiKey, saved)}
      onTest={saved ? () => testConnection(saved) : undefined}
    />
  );
}
