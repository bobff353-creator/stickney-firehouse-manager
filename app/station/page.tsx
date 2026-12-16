import AuthGateway from '../auth-gateway';
import { getPortalDepartment } from '../department-portal';
import { stickneyBoard } from '../respond-device';
import { notFound, redirect } from 'next/navigation';

export default async function Station({searchParams}:{searchParams:Promise<{display?:string}>}){
  const department=await getPortalDepartment();
  if(department.isolated||!stickneyBoard(department.id))notFound();
  if((await searchParams).display!=='tv')redirect('/station?display=tv');
  return <AuthGateway department={department} station/>;
}
