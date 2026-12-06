import { notFound } from "next/navigation";
import { BuyerPilot } from "./pilot";

export const dynamic="force-dynamic";
export default function Page(){
  if(process.env.STOREFRONT_ACCOUNT_ENABLED!=="1")notFound();
  return <BuyerPilot/>;
}
