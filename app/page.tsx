import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import AuthGateway from "./auth-gateway";
import { getPortalDepartment } from './department-portal';

export default async function Home() {
  if ((await cookies()).has('__Host-station-tv')) redirect('/station?display=tv');
  return <AuthGateway department={await getPortalDepartment()} />;
}
