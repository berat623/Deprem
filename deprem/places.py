"""Yer adları: en yakın yerleşim ve çevredeki ilçe/şehir merkezleri (GeoNames, CC BY 4.0).
Tabloyu yenilemek için: python -m deprem.places TR.zip cities500.zip admin1CodesASCII.txt"""
import collections
import functools
import gzip
import json
import re
import unicodedata

import numpy as np

from . import config, geo

FILE = config.ASSETS / "places.json.gz"
DIRS = ("kuzeyi", "kuzeydoğusu", "doğusu", "güneydoğusu", "güneyi", "güneybatısı", "batısı", "kuzeybatısı")
COUNTRY = dict(TR="Türkiye", GR="Yunanistan", BG="Bulgaristan", GE="Gürcistan", AM="Ermenistan", AZ="Azerbaycan", IR="İran", IQ="Irak", SY="Suriye", CY="Kıbrıs",
               RO="Romanya", RU="Rusya", UA="Ukrayna", LB="Lübnan", IL="İsrail", PS="Filistin", JO="Ürdün", EG="Mısır", LY="Libya", MK="Kuzey Makedonya", RS="Sırbistan",
               AL="Arnavutluk", XK="Kosova", MD="Moldova", ME="Karadağ", SA="Suudi Arabistan", TM="Türkmenistan", KZ="Kazakistan", IT="İtalya", HU="Macaristan", GB="Kıbrıs")       # GB: Kıbrıs'taki üs bölgeleri
GONE = ("PPLQ", "PPLH", "PPLW", "PPLCH")                                  # terk edilmiş, tarihî, yıkılmış yerleşimler
LATIN = {"AL", "AZ", "HU", "IT", "MD", "ME", "MK", "RO", "RS", "XK"}     # kendi yazısı Latin olan ülkelerin harfleri korunur
# Türkçede yerleşik adı olan yabancı yerleşimler; anahtar, GeoNames adının işaretsiz hâli (Vikiveri'deki Türkçe adlarla karşılaştırıldı)
TURKISH = {cc: dict(x.split("=") for x in s.split(";")) for cc, s in dict(
    GR="Athens=Atina;Thessaloniki=Selanik;Patra=Patras;Piraeus=Pire;Irakleion=Kandiye;Rhodes=Rodos;Chania=Hanya;Rethymno=Resmo;Mytilene=Midilli;Chios=Sakız;Kos=İstanköy;Samos=Sisam;Serres=Serez;"
       "Alexandroupoli=Dedeağaç;Komotini=Gümülcine;Xanthi=İskeçe;Ioannina=Yanya;Korinthos=Korint;Preveza=Preveze;Arta=Narda;Nafpaktos=İnebahtı;Kastoria=Kesriye;Veroia=Karaferye;Edessa=Vodina;"
       "Tripoli=Tripoliçe;Chalkida=Halkida;Didymoteicho=Dimetoka;Soufli=Sofulu;Feres=Ferecik;Sapes=Şapçı;Echinos=Şahin;Ierapetra=Yerapetra;Kalymnos=Kalimnos;Thasos=Taşoz;Mykonos=Mikonos",
    BG="Sofia=Sofya;Plovdiv=Filibe;Burgas=Burgaz;Stara Zagora=Eski Zağra;Nova Zagora=Yeni Zağra;Ruse=Rusçuk;Pleven=Plevne;Shumen=Şumnu;Dobrich=Dobriç;Haskovo=Hasköy;Kardzhali=Kırcaali;Pazardzhik=Pazarcık;"
       "Kyustendil=Köstendil;Targovishte=Eski Cuma;Silistra=Silistre;Lovech=Lofça;Svishtov=Ziştovi;Kazanlak=Kazanlık;Petrich=Petriç;Harmanli=Harmanlı;Veliko Turnovo=Veliko Tırnovo;Balchik=Balçık;"
       "Chirpan=Çırpan;Ihtiman=İhtiman;Peshtera=Peştera;Provadia=Provadya;Gulubovo=Gılıbovo;Devnya=Devne",
    GE="Tbilisi=Tiflis;Batumi=Batum;Sokhumi=Sohum;Akhaltsikhe=Ahıska;Akhalkalaki=Ahılkelek;Tskhinvali=Tshinvali;Stantsiya Novyy Afon=Yeni Afon;Khashuri=Haşuri;Zestaponi=Zestafoni;Borjomi=Borcomi;"
       "Chiatura=Çiatura;Ochamchire=Oçamçira;Tqibuli=Tkibuli;Khoni=Honi;Mtskheta=Mtsheta;Chakvi=Çakvi;Lanchkhuti=Lançhuti;Sachkhere=Saçhere;Tsalenjikha=Tsalenciha;Khobi=Hobi;Akhaldaba=Ahaldaba;Jvara=Cvari;"
       "Makhinjauri=Mahincauri;Sadakhlo=Sadahlo;Dusheti=Duşeti;Ochkhamuri=Oçhamuri",
    AM="Yerevan=Erivan;Gyumri=Gümrü;Vagharshapat=Eçmiadzin;Dilijan=Dilican;Ijevan=İcevan;Artashat=Artaşat;Ashtarak=Aştarak;Charentsavan=Çarentsavan;Yeghvard=Yeğvard;Yeghegnadzor=Yeğegnadzor;"
       "Akhuryan=Ahuryan;Sarukhan=Saruhan;Kasakh=Kasah;Tashir=Taşir",
    AZ="Baku=Bakü;Sumgayit=Sumgayıt;Ganja=Gence;Khirdalan=Hırdalan;Yevlakh=Yevlah;Mingachevir=Mingeçevir;Naxcıvan=Nahçıvan;Lankaran=Lenkeran;Sheki=Şeki;Xacmaz=Haçmaz;Barda=Berde;Shamkhir=Şemkir;"
       "Aghjabadi=Ağcabedi;Shamakhi=Şamahı;Aghdam=Ağdam;Jalilabad=Celilabad;Imishli=İmişli;Zaqatala=Zakatala;Ismayilli=İsmayıllı;Siyazan=Siyezen;Divichibazar=Şabran;Hacıqabul=Hacıkabul;Quba=Guba;Aghsu=Ağsu;"
       "Gazakh=Kazah;Tartar=Terter;Goygol=Göygöl;Shusha=Şuşa;Kyurdarmir=Kürdemir;Pushkino=Bilesuvar;Əhmədbəyli=Ahmedbeyli;Qusar=Kusar;Ujar=Ucar;Govlar=Kovlar;Beylagan=Beylegan;Belokany=Balaken;"
       "Gadabay=Gedebey;Julfa=Culfa;Xudat=Hudat;Geytepe=Göytepe;Aghstafa=Ağstafa;Bakıxanov=Bakıhanov;Sharur City=Şerur;Babak=Babek;Jahri=Cehri;Nehram=Nehrem;Khankendi=Hankendi;Khojaly=Hocalı;Jabrayil=Cebrayıl;Qubadlı=Kubadlı;Askyaran=Askeran",
    IR="Tabriz=Tebriz;Kermanshah=Kirmanşah;Rasht=Reşt;Orumiyeh=Urmiye;Hamadan=Hemedan;Arak=Erak;Ardabil=Erdebil;Zanjan=Zencan;Sanandaj=Senendec;Khorramabad=Hürremabad;"
       "Dezful=Dizful;Maragheh=Meraga;Borujerd=Burucerd;Khuy=Hoy;Malayer=Melayer;Piranshahr=Piranşehir;Saqqez=Sakkız;Ilam=İlam;Marivan=Merivan;Miandoab=Miyandoab;Marand=Merend;Bandar-e Anzali=Bender Enzeli;"
       "Baneh=Bane;Mianeh=Miyane;Meshgin Shahr=Meşginşehr;Eslamabad-e Gharb=İslamabad Garb;Kuhdasht=Kuhdeşt;Qorveh=Gurve;Naqadeh=Nekede;Nahavand=Nihavend;Harsin=Hersin;Asadabad=Esadabad;Javanrud=Cevanrud;"
       "Kangavar=Kengaver;Khalkhal=Halhal;Oshnaviyeh=Uşnu;Khorramdarreh=Hürremdere;Bijar=Bicar;Sardasht=Serdeşt;Sarpol-e Zahab=Serpol Zehab;Sarab=Serab;Azarshahr=Azerşehr;Poldasht=Poldeşt;"
       "Shahin Dezh=Şahindej;Hadishahr=Hadişehr;Divandarreh=Divandere;Ajab Shir=Acebşir;Qarah Zia od Din=Karaziyaeddin;Showt=Şot;Shabestar=Şebister;Khosrowshahr=Hüsrevşah;Hashtrud=Heştrud;"
       "Qasr-e Shirin=Kasr-ı Şirin;Seyah Cheshmeh=Siyahçeşme;Ilkhchi=İlhıcı;Bileh Savar=Bilesuvar;Julfa=Culfa;Bazargan=Bazergan;Hashtpar=Heştper;Gilan-e Gharb=Gilan Garb;Rezvanshahr=Rızvanşehr;"
       "Poldokhtar=Poldohter;Darreh Shahr=Dereşehr;Shushtar=Şüşter;Andimeshk=Andimeşk;Shazand=Şazend;Aleshtar=Aleşter;Sonqor=Sungur;Eqbaliyeh=İkbaliye",
    IQ="Baghdad=Bağdat;Mosul=Musul;Karbala=Kerbela;Najaf=Necef;Al Hillah=Hille;Kirkuk=Kerkük;Sulaymaniyah=Süleymaniye;Dihok=Duhok;Al-Kut=Kut;Zaxo=Zaho;Al Fallujah=Felluce;Abu Ghurayb=Ebu Gureyb;Khanaqin=Hanekin;"
       "Bayji=Beyci;Ash Sharqat=Şirkat;Al Miqdadiyah=Mikdadiye;Baqubah=Bakuba;Qeładize=Kaladize;Al Hindiyah=Hindiye;Al Mahmudiyah=Mahmudiye;Tuz Khurmatu=Tuzhurmatu;Ranyah=Ranya;"
       "Akra=Akre;Aqrah=Akre;Nahiyat al Iskandariyah=İskenderiye;Al Qaim=Kaim;Khalis=Halis;Baladruz=Beledruz;Halabja=Halepçe;Derbendixan=Derbendihan;Sheladiz=Şeladize;Al-Hamdaniya=Hamdaniye;"
       "Koysinceq=Köysancak;Jamjamal=Çemçemal;Balad=Beled;Sinjar=Sincar;Shaqlawah=Şaklava;Hadithah=Hadise;Mandali=Mendeli;Baynjiwayn=Pencevin;Anah=Ane;Ad Dujayl=Düceyil;Tallkayf=Telkeyf;Ruwandiz=Revanduz;"
       "Ar Rutbah=Rutba;Tazah Khurmatu=Tazehurmatu;Bartalah=Bartella;Seyid Sadiq=Seyit Sadık;Al Amadiyah=Amediye",
    SY="Aleppo=Halep;Damascus=Şam;Homs=Humus;Latakia=Lazkiye;Ar Raqqah=Rakka;Hamah=Hama;Al Hasakah=Haseke;Deir ez-Zor=Deyrizor;Al Qamishli=Kamışlı;Al Bab=El Bab;Idlib=İdlib;Jaramana=Ceramana;Manbij=Münbiç;"
       "Dara=Dera;As Salamiyah=Selemiye;Al-Tabqa=Tabka;Izaz=Azez;Jablah=Cebele;As Safirah=Sefire;As-Suwayda=Süveyda;Albu Kamal=Ebu Kemal;Al Mayadin=Meyadin;Ar Rastan=Restan;Tadmur=Palmira;"
       "Ayn al Arab=Ayn el Arab;An Nabk=Nebek;Khan Shaykhun=Han Şeyhun;Al Qusayr=Kuseyr;Jisr ash Shughur=Cisr eş Şuğur;Baniyas=Banyas;Tallbisah=Telbise;Al Qunaytirah=Kuneytra;Saraqib=Serakib;Salqin=Salkin;"
       "Binnish=Binniş;Tall Rifat=Tel Rıfat;Jarabulus=Cerablus;Kafr Zayta=Kefr Zita;Az Zabadani=Zebedani;Amuda=Amude;Al Malikiyah=Malikiye;Ad Darbasiyah=Derbesiye;Ras al Ayn=Resulayn;Tall Abyad=Tel Abyad;"
       "Jindayris=Cinderes;Kafr Takharim=Kefr Taharim;Maarratmisrin=Maarrat Misrin;Maarrat an Numan=Maarratünnuman;Tallkalakh=Tel Kelah;Nawa=Neva;Nubl=Nubbul",
    CY="Nicosia=Lefkoşa;Limassol=Limasol;Larnaca=Larnaka;Famagusta=Gazimağusa;Kyrenia=Girne;Paphos=Baf;Morfou=Güzelyurt;Kato Lakatameia=Lakadamya;Rizokarpaso=Dipkarpaz;Trikomo=İskele;Lefka=Lefke;"
       "Lapithos=Lapta;Lefkonoiko=Geçitkale;Aigialousa=Yeni Erenköy;Pergamos=Beyarmudu;Leonarisso=Ziyamet;Achna=Düzce;Kato Pyrgos=Aşağı Pirgo",
    RU="Makhachkala=Mahaçkale;Sochi=Soçi;Grozny=Grozni;Nalchik=Nalçik;Cherkessk=Çerkessk;Khasavyurt=Hasavyurt;Gelendzhik=Gelencik;Izberbash=İzberbaş;Yessentuki=Yesentuki;Achkhoy-Martan=Açhoy-Martan;"
       "Karachayevsk=Karaçayevsk;Chegem=Çegem;Shali=Şali;Kurchaloy=Kurçaloy",
    UA="Sevastopol=Sivastopol;Simferopol=Akmescit;Kerch=Kerç;Yevpatoriya=Gözleve;Feodosiya=Kefe;Bakhchysaray=Bahçesaray;Alushta=Aluşta;Balaklava=Balıklava",
    LB="Beirut=Beyrut;Tripoli=Trablusşam;Sidon=Sayda;Tyre=Sur;Jounieh=Cuniye;Nabatiye et Tahta=Nebatiye;Byblos=Cübeyl;El Hermel=Hermel;Aarsal=Arsal;En Naqoura=Nakura",
    IL="Jerusalem=Kudüs;Haifa=Hayfa;Acre=Akka;Nazareth=Nasıra;Tiberias=Taberiye;Jaffa=Yafa", PS="Gaza=Gazze;Hebron=El Halil;Janin=Cenin;Tulkarm=Tulkerim;Jericho=Eriha;Bethlehem=Beytüllahim",
    JO="Irbid=İrbid;Zarqa=Zerka;Ar Ramtha=Remse;Ajlun=Aclun;Jarash=Ceraş", LY="Benghazi=Bingazi;Al Bayda=Beyda;Darnah=Derne;Al Marj=Merc;Shahhat=Şahhat",
    MK="Skopje=Üsküp;Kumanovo=Kumanova;Prilep=Pirlepe;Bitola=Manastır;Tetovo=Kalkandelen;Veles=Köprülü;Shtip=İştip;Ohrid=Ohri;Kavadarci=Kavadar;Kochani=Koçana;Strumica=Ustrumca;Kicevo=Kırçova;"
       "Radovis=Radoviş;Gevgelija=Gevgeli;Debar=Debre;Resen=Resne;Delcevo=Delçevo;Probishtip=Probiştip",
    RO="Bucharest=Bükreş;Constanta=Köstence;Medgidia=Mecidiye;Mangalia=Mangalya;Tulcea=Tulça;Craiova=Krayova", RS="Belgrade=Belgrad;Nis=Niş;Novi Pazar=Yeni Pazar", XK="Pristina=Priştine;Peje=İpek;Gjakove=Yakova;Mitrovice=Mitroviça;Gjilan=Gilan;Ferizaj=Ferizovik",
    AL="Korce=Görice;Gjirokaster=Ergiri;Sarande=Saranda").items()}


SPELL = {"Beypazari": "Beypazarı", "Selcuklu": "Selçuklu", "Ulukisla": "Ulukışla", "Yesilhisar": "Yeşilhisar", "Yahyali": "Yahyalı", "Incesu": "İncesu", "Cihanbeyli District": "Cihanbeyli", "Lâpseki": "Lapseki",
         "Lâlapaşa": "Lalapaşa", "Şarkîkaraağaç": "Şarkikaraağaç", "Şebin Karahisar": "Şebinkarahisar", "Uzumlu": "Üzümlü", "İnegol": "İnegöl", "Nazimiye": "Nazımiye", "Şefaatlı": "Şefaatli"}


def plain(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c) and c not in "‘’ʻʼ'`")


def turkish(name, cc):
    """Yabancı yerleşimin Türkçe adı; yoksa çeviri yazı işaretlerinden arındırılmış hâli."""
    return TURKISH.get(cc, {}).get(plain(name), name if cc in LATIN else plain(name))


def tidy(name):
    """Türkiye'deki yerleşimin adı: GeoNames'in eklediği ikinci ad atılır, bozuk harfler ve yazım yanlışları düzelir."""
    name = re.split(r"\s*[/,]\s*", name)[0].translate(str.maketrans("ōŌṣṢūŪāĀīĪţŢ", "öÖşŞüÜaAiİtT"))
    return SPELL.get(name, name)


def district(name, province):
    """İlçe adı; merkez ilçe ilin adını alır (GeoNames'te Usak, Elazig, Siirt Merkez)."""
    name, flat = tidy(name), lambda s: plain(s.replace("ı", "i")).lower()
    return province if flat(name) in (flat(province), flat(province) + " merkez", flat(province) + " merkez ilcesi") else name


@functools.cache
def _load():
    with gzip.open(FILE, "rt", encoding="utf-8") as f:
        d = json.load(f)
    return d["name"], d["area"], d["areas"], *(np.array(d[k]) for k in ("lat", "lon", "town", "pop"))


def _near(lat, lon, km):
    """Uzaklığa göre sıralı (km, sıra no); önce düzlem yaklaşımıyla eler."""
    _, _, _, la, lo, *_ = _load()
    x, y = (lo - lon) * 111.32 * np.cos(np.radians(lat)), (la - lat) * 111.2
    d = np.hypot(x, y)
    i = np.flatnonzero(d < km)
    return [(float(d[j]), int(j)) for j in i[np.argsort(d[i])]]


def describe(lat, lon):
    """{"name": "Sivrice (Elazığ)", "near": "Gözeli", "km": 2.1, "dir": "kuzeyi", "country": "Türkiye"}"""
    name, area, areas, la, lo, *_ = _load()
    near = _near(lat, lon, 30) or _near(lat, lon, 600)
    if not near:
        return dict(name=f"{lat:.2f} K, {lon:.2f} D", near="", km=None, dir="", country="")
    d, i = near[0]
    votes = collections.Counter(area[j] for _, j in near[:9] if areas[area[j]][0])         # tek yerleşimin yanlış il kaydı yanıltmasın
    district, region, country = areas[votes.most_common(1)[0][0] if votes and areas[area[i]][2] == "Türkiye" else area[i]]
    az = geo.dist_az(la[i], lo[i], lat, lon)[1]
    return dict(name=f"{district or name[i]} ({region or country})", near=name[i], km=round(d, 1), dir=DIRS[round(az / 45) % 8], country=country)


def around(lat, lon, km):
    """Çevredeki ilçe ve şehir merkezleri, yakından uzağa."""
    name, _, _, la, lo, town, pop = _load()
    return [dict(name=name[i], lat=float(la[i]), lon=float(lo[i]), d=round(d, 1), pop=int(pop[i])) for d, i in _near(lat, lon, km) if town[i]]


def build(tr_zip, cities_zip, admin1):
    import io
    import zipfile

    def rows(path, member):
        with zipfile.ZipFile(path) as z, z.open(member) as f:
            yield from (line.rstrip("\n").split("\t") for line in io.TextIOWrapper(f, encoding="utf-8"))
    with open(admin1, encoding="utf-8") as f:
        province = {r[0][3:]: r[1].replace(" Province", "").replace("Istanbul", "İstanbul").replace("Canakkale", "Çanakkale") for r in (x.split("\t") for x in f) if r[0].startswith("TR.")}
    tr = list(rows(tr_zip, "TR.txt"))
    districts = {(r[10], r[11]): r[1].replace(" İlçesi", "").split(" / ")[0] for r in tr if r[7] == "ADM2"}
    out, areas = [], {}
    la0, la1, lo0, lo1 = config.GRID
    for r in tr:
        if r[6] == "P" and r[7] not in GONE:
            d, p = districts.get((r[10], r[11]), ""), province.get(r[10], "")
            out.append((tidy(r[1].replace("Istanbul", "İstanbul")), (d and district(d, p), p, "Türkiye"), r, r[7] in ("PPLC", "PPLA", "PPLA2")))
    for r in rows(cities_zip, "cities500.txt"):
        if r[8] != "TR" and r[7] not in GONE and not re.search("[\u0370-\u052f]", r[1]) and la0 <= float(r[4]) <= la1 and lo0 <= float(r[5]) <= lo1:
            out.append((turkish(r[1], r[8]), ("", "", COUNTRY.get(r[8], r[8])), r, int(r[14] or 0) >= 20000 and r[7] != "PPLX"))       # PPLX: şehrin semti
    data = dict(name=[o[0] for o in out], area=[areas.setdefault(o[1], len(areas)) for o in out], areas=[], lat=[round(float(o[2][4]), 3) for o in out],
                lon=[round(float(o[2][5]), 3) for o in out], town=[int(o[3]) for o in out], pop=[int(o[2][14] or 0) for o in out])
    data["areas"] = list(areas)
    with gzip.open(FILE, "wt", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return len(out)


if __name__ == "__main__":
    import sys
    print(build(*sys.argv[1:4]), "yer")
